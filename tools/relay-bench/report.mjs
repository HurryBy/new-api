import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { quantile } from './protocols.mjs';

const median = (values) => quantile(values.filter(Number.isFinite), 0.5);
const number = (value, decimals = 2) => Number.isFinite(value) ? value.toFixed(decimals) : 'N/A';
const mb = (value) => Number.isFinite(value) ? number(value / 1024 / 1024, 1) : 'N/A';

export function processMetrics(entry, definitions, samples, logicalCpus) {
  const configuredNames = entry.processNames;
  const selected = definitions.filter((definition) => configuredNames ? configuredNames.includes(definition.name) : (entry.engine === 'direct' ? false : entry.engine === 'go' ? definition.name === 'go' : definition.name.startsWith(entry.engine)));
  const perProcess = selected.map((definition) => {
    const rows = samples.filter((sample) => sample.pid === definition.pid && !sample.error).sort((a, b) => a.timestampMs - b.timestampMs);
    const during = rows.filter((row) => row.timestampMs >= entry.wallStartMs && row.timestampMs <= entry.wallEndMs);
    const first = rows.filter((row) => row.timestampMs <= entry.wallStartMs).at(-1) ?? during[0];
    const last = rows.find((row) => row.timestampMs >= entry.wallEndMs) ?? during.at(-1);
    if (!first || !last || last.timestampMs <= first.timestampMs) return { name: definition.name, unavailable: true };
    const wallSeconds = (last.timestampMs - first.timestampMs) / 1000;
    const cpuSeconds = last.cpuSeconds - first.cpuSeconds;
    return { name: definition.name, pid: definition.pid, samples: during.length, sampleSpanSeconds: wallSeconds, cpuSeconds, cpuCoreEquivalent: cpuSeconds / wallSeconds, cpuMachinePercent: cpuSeconds / wallSeconds * 100 / logicalCpus, peakWorkingSetBytes: Math.max(...during.map((row) => row.workingSetBytes), first.workingSetBytes, last.workingSetBytes), peakPrivateBytes: Math.max(...during.map((row) => row.privateBytes), first.privateBytes, last.privateBytes), ioReadBytes: first.ioValid && last.ioValid ? last.readBytes - first.readBytes : null, ioWriteBytes: first.ioValid && last.ioValid ? last.writeBytes - first.writeBytes : null, ioOtherBytes: first.ioValid && last.ioValid ? last.otherBytes - first.otherBytes : null, pageFaults: last.pageFaultCount - first.pageFaultCount };
  });
  if (!perProcess.length || perProcess.some((process) => process.unavailable)) return { perProcess, available: false };
  return { available: true, perProcess, cpuSeconds: perProcess.reduce((sum, process) => sum + process.cpuSeconds, 0), cpuCoreEquivalent: perProcess.reduce((sum, process) => sum + process.cpuCoreEquivalent, 0), cpuMachinePercent: perProcess.reduce((sum, process) => sum + process.cpuMachinePercent, 0), peakWorkingSetBytes: perProcess.reduce((sum, process) => sum + process.peakWorkingSetBytes, 0), peakPrivateBytes: perProcess.reduce((sum, process) => sum + process.peakPrivateBytes, 0), ioReadBytes: perProcess.every((process) => process.ioReadBytes !== null) ? perProcess.reduce((sum, process) => sum + process.ioReadBytes, 0) : null, ioWriteBytes: perProcess.every((process) => process.ioWriteBytes !== null) ? perProcess.reduce((sum, process) => sum + process.ioWriteBytes, 0) : null };
}

export function generateReport(summary, samples) {
  const resources = new Map(summary.cases.map((entry) => [entry.id, processMetrics(entry, summary.processDefinitions, samples, summary.machine.logicalCpus)]));
  const lines = [
    `# ${summary.config.reportTitle ?? 'new-api 原 Go 网关 / Go + Rust 转发引擎本地压测'}`,
    '',
    `生成时间：${summary.completedAt ?? '未完成'}。分支：\`${summary.gitBranch}\`；基线提交：\`${summary.gitCommit}\`。`,
    ...(summary.stopReason ? ['', `停止原因：${summary.stopReason}`] : []),
    '',
    `全部请求使用本机模拟上游。每个对话计划 ${summary.schedule.tps} 个 synthetic token/s，首内容计划 ${summary.schedule.ttftMs} ms，输出 ${summary.schedule.tokenCount} 个单位。每个带编号标记是一个可核验的合成 token 单位，不以文本长度或模型分词器估计 token。`,
    '',
    `每协议与并发各 ${summary.config.repeats} 次独立重复，每次 ${summary.config.waves} 波闭环请求，独立 direct-upstream 对照；各引擎顺序轮换。客户端 ${summary.config.clientWorkers} 个工作线程。初始连接池在 ${summary.config.launchRampMs ?? 0} ms 内渐进建立，所有引擎策略一致，TTFT 从每个实际发起请求开始。warm-up 完整校验后测量。模拟器 ${summary.schedule.scheduler ?? '未知'} 调度，使用绝对 deadline；deadline-spin 忙轮询最高占一个模拟器 CPU 核，模拟器资源单独计数。`,
    `客户端连接池跨 case 持久复用：${Boolean(summary.config.persistentClientPools)}。这避免 Windows 短生命周期连接的 TIME_WAIT/本地临时端口耗尽影响网关比较；初始扩大连接池也遵循相同 ramp。`,
    '',
    'TPS 为每个对话 (实际内容标记数 − 1) / (最后标记到达 − 首标记到达)，排除 TTFT。TTFT 从客户端开始请求到首内容标记，角色、元信息、空文本不计首 token。ITL 为相邻内容标记到达间隔；同网络包多个标记仍保留各标记的同一到达时刻。各表 p50/p90/p95 是每次独立运行的对应分位数再取中位数，不是把三次运行混为一个样本。',
    '',
    summary.config.scopeDescription ?? 'Go 基线为完整现有 new-api 网关；Rust 行包含 Go 管理/鉴权/计费主机与新增 Rust 传输进程。direct 行仅用于同负载对照。压测协议覆盖四种原生文本流式接口，不代表全部提供商、工具、多模态、重试/计费路径已完成等价验收。',
    '',
    `机器：${summary.machine.cpuModel}，${summary.machine.logicalCpus} 逻辑 CPU，RAM ${mb(summary.machine.totalMemoryBytes)} MiB；${summary.machine.platform} ${summary.machine.osRelease} ${summary.machine.architecture}；Node ${summary.machine.nodeVersion}。`,
    `二进制磁盘占用：${(summary.binaries ?? []).map((binary) => `${binary.engine} ${binary.path}: ${mb(binary.bytes)} MiB`).join('；') || '未配置二进制路径'}。构建与磁盘硬件信息：${summary.config.buildMetadata ? JSON.stringify(summary.config.buildMetadata) : '参见 fixture manifest'}。`,
    '',
    '## 单对话速度与延迟',
    '',
    '| 协议 | 并发 | 引擎 | 成功/请求 | TPS p50/p90/p95 | TTFT ms p50/p90/p95 | 总耗时 ms p50/p90/p95 | ITL ms p50/p90/p95 |',
    '|---|---:|---|---:|---:|---:|---:|---:|',
  ];
  const groups = new Map();
  for (const entry of summary.cases) { const key = `${entry.protocol}/${entry.concurrency}/${entry.engine}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(entry); }
  const p = (entries, name) => ['p50', 'p90', 'p95'].map((percentile) => number(median(entries.map((entry) => entry.metrics[name][percentile])))).join(' / ');
  for (const entries of groups.values()) { const entry = entries[0]; lines.push(`| ${entry.protocol} | ${entry.concurrency} | ${entry.engine} | ${entries.reduce((sum, item) => sum + item.complete, 0)} / ${entries.reduce((sum, item) => sum + item.requests, 0)} | ${p(entries, 'conversationTps')} | ${p(entries, 'ttftMs')} | ${p(entries, 'totalMs')} | ${p(entries, 'itlMs')} |`); }
  const failedCases = summary.cases.filter((entry) => entry.errors);
  if (summary.config.engines.some((engine) => engine.requiredNativeRoute)) {
    lines.push('', '## 原生 Rust 路径核验', '', '| 协议 | 并发 | Rust route / 请求 |', '|---|---:|---:|');
    for (const entries of groups.values()) {
      const entry = entries[0];
      if (!summary.config.engines.find((engine) => engine.name === entry.engine)?.requiredNativeRoute) continue;
      lines.push(`| ${entry.protocol} | ${entry.concurrency} | ${entries.reduce((sum, item) => sum + (item.nativeRouteCounts?.rust ?? 0), 0)} / ${entries.reduce((sum, item) => sum + item.requests, 0)} |`);
    }
    lines.push('', 'Rust 完整请求除 marker/usage/terminal 外还必须收到 x-newapi-native-route: rust；缺失或 Go fallback 无法计为原生成功。');
  }
  if (failedCases.length) {
    lines.push('', '发生错误的 case 延迟分位数只包含成功请求，不能视为完整并发吞吐/转发性能通过。失败请求、未到上游的准入失败及实际 mock max-active 必须一起评价。', '', '| Case | 失败/请求 | 类别 |', '|---|---:|---|');
    for (const entry of failedCases) lines.push(`| ${entry.id} | ${entry.errors} / ${entry.requests} | ${entry.engine === 'direct' ? '客户端到 mock 连接/协议路径' : '网关准入、上游请求或协议路径；逐请求 HTTP 状态与错误见原始 JSON'}：${JSON.stringify(entry.errorCategories ?? { unclassified: entry.errors })} |`);
  }
  const incompleteConcurrency = summary.cases.filter((entry) => entry.generator.maximumActive < entry.concurrency);
  if (incompleteConcurrency.length) {
    lines.push('', '以下 case 达到目标客户端在途请求数，但未达到同样数量的实际模拟器生成流。准入/计费队列是观测结果的一部分，不能称作已经验证目标数量的同时生成会话。', '', '| Case | 目标在途 | 实际生成流峰值 |', '|---|---:|---:|');
    for (const entry of incompleteConcurrency) lines.push(`| ${entry.id} | ${entry.concurrency} | ${entry.generator.maximumActive} |`);
  }
  lines.push('', '## 相对 direct 对照的损耗及 Rust 前后差异', '', '| 协议 | 并发 | direct TPS p50 | Go TPS p50 | Rust TPS p50 | Go TPS 损耗 % | Rust TPS 损耗 % | Rust TPS 提升 % | Go TTFT 附加 ms | Rust TTFT 附加 ms | TTFT 变化 ms Rust−Go |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const protocol of summary.config.protocols ?? ['chat', 'responses', 'claude', 'gemini']) {
    for (const concurrency of summary.config.concurrencies) {
      const direct = groups.get(`${protocol}/${concurrency}/direct`);
      const go = groups.get(`${protocol}/${concurrency}/go`);
      const rust = groups.get(`${protocol}/${concurrency}/rust`);
      if (!direct || !go || !rust) continue;
      const tpsDirect = median(direct.map((entry) => entry.metrics.conversationTps.p50));
      const tpsGo = median(go.map((entry) => entry.metrics.conversationTps.p50));
      const tpsRust = median(rust.map((entry) => entry.metrics.conversationTps.p50));
      const ttftDirect = median(direct.map((entry) => entry.metrics.ttftMs.p50));
      const ttftGo = median(go.map((entry) => entry.metrics.ttftMs.p50));
      const ttftRust = median(rust.map((entry) => entry.metrics.ttftMs.p50));
      lines.push(`| ${protocol} | ${concurrency} | ${number(tpsDirect)} | ${number(tpsGo)} | ${number(tpsRust)} | ${number((tpsDirect - tpsGo) / tpsDirect * 100)} | ${number((tpsDirect - tpsRust) / tpsDirect * 100)} | ${number((tpsRust / tpsGo - 1) * 100)} | ${number(ttftGo - ttftDirect)} | ${number(ttftRust - ttftDirect)} | ${number(ttftRust - ttftGo)} |`);
    }
  }
  lines.push('', '固定 50 TPS 的上游限定单对话输出速度。某次客户端 TPS 略高于上游/direct 可能是首包缓存或末端合并压缩了测量窗口，不能解释为模型生成加速；负损耗与小幅差异应结合重复波动、ITL 与模拟器实际调度查看。', '', '## CPU、内存与进程 I/O', '', 'Windows 使用 GetProcessIoCounters / Process.TotalProcessorTime / WorkingSet64 / PrivateMemorySize64 采样。CPU core-equivalent = ΔCPU秒 / Δ墙钟秒；machine% 再除以逻辑 CPU 数。Rust 多进程数值相加，内存为各进程区间峰值之和，因此保守上界而非精确同步峰值。采样窗口以开始前/结束后最近样本括住测量区间。', '', '进程 Read/Write bytes 是 Windows 进程 I/O 总量，包含文件、网络与设备，不能单独标作磁盘读写。physical disk 样本是全机器物理盘计数器，受其他进程影响；没有 ETW 进程磁盘归因。', '', '| 协议 | 并发 | 引擎 | RSS 峰值 MiB | Private 峰值 MiB | CPU core-equivalent | CPU machine% | CPU 秒 | I/O Read MiB | I/O Write MiB | 测试墙钟秒 |', '|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const entries of groups.values()) {
    const entry = entries[0];
    if (entry.engine === 'direct') continue;
    const metrics = entries.map((item) => resources.get(item.id));
    lines.push(`| ${entry.protocol} | ${entry.concurrency} | ${entry.engine} | ${mb(median(metrics.map((item) => item.peakWorkingSetBytes)))} | ${mb(median(metrics.map((item) => item.peakPrivateBytes)))} | ${number(median(metrics.map((item) => item.cpuCoreEquivalent)))} | ${number(median(metrics.map((item) => item.cpuMachinePercent)))} | ${number(median(metrics.map((item) => item.cpuSeconds)))} | ${mb(median(metrics.map((item) => item.ioReadBytes)))} | ${mb(median(metrics.map((item) => item.ioWriteBytes)))} | ${number(median(entries.map((item) => item.client.wallMs / 1000)))} |`);
  }
  lines.push('', '## 重复波动', '', '| 协议 | 并发 | 引擎 | 单次 TPS p50 范围 | 单次 TTFT p50 ms 范围 | 单次总耗时 p95 ms 范围 |', '|---|---:|---|---:|---:|---:|');
  for (const entries of groups.values()) {
    const entry = entries[0];
    const range = (name, percentile) => { const values = entries.map((item) => item.metrics[name][percentile]).filter(Number.isFinite); return values.length ? `${number(Math.min(...values))} – ${number(Math.max(...values))}` : 'N/A'; };
    lines.push(`| ${entry.protocol} | ${entry.concurrency} | ${entry.engine} | ${range('conversationTps', 'p50')} | ${range('ttftMs', 'p50')} | ${range('totalMs', 'p95')} |`);
  }
  lines.push('', '## 每条路径相对本轮模拟器的损耗', '', '以下使用该引擎运行期间模拟器的实际发射 TPS 与实际首发时间，避免把计划 50 TPS 当作高负载下实际生成速度。首 token 附加耗时还包含连接、请求到达上游与客户端处理，未做时钟关联的单请求归因。', '', '| 协议 | 并发 | 引擎 | 模拟实际 TPS p50 | 客户端 TPS p50 | TPS 差值 % | TTFT 附加 ms |', '|---|---:|---|---:|---:|---:|---:|');
  for (const entries of groups.values()) {
    const entry = entries[0];
    const generatedTps = median(entries.map((item) => item.generator.generator.achievedTps.p50));
    const observedTps = median(entries.map((item) => item.metrics.conversationTps.p50));
    const additionalTtft = median(entries.map((item) => item.metrics.ttftMs.p50 - item.generator.generator.actualTtftMs.p50));
    lines.push(`| ${entry.protocol} | ${entry.concurrency} | ${entry.engine} | ${number(generatedTps)} | ${number(observedTps)} | ${number((generatedTps - observedTps) / generatedTps * 100)} | ${number(additionalTtft)} |`);
  }
  lines.push('', '## 模拟上游实际调度及客户端有效性', '', '| 协议 | 并发 | 引擎 | 模拟 TPS p50 | 模拟 TTFT p50 ms | 最大调度滑移 p95 ms | Mock max active | 客户端 max active | 客户端循环延迟 p95 ms | 请求发起跨度 p95 ms |', '|---|---:|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const entries of groups.values()) { const entry = entries[0]; lines.push(`| ${entry.protocol} | ${entry.concurrency} | ${entry.engine} | ${number(median(entries.map((item) => item.generator.generator.achievedTps.p50)))} | ${number(median(entries.map((item) => item.generator.generator.actualTtftMs.p50)))} | ${number(median(entries.map((item) => item.generator.generator.maxSlippageMs.p95)))} | ${median(entries.map((item) => item.generator.maximumActive))} | ${median(entries.map((item) => item.client.maxActive))} | ${number(median(entries.flatMap((item) => item.client.workerEventLoopDelayP95Ms)))} | ${number(median(entries.map((item) => item.metrics.requestLaunchSpreadMs.p95)))} |`); }
  const disks = samples.filter((sample) => sample.kind === 'physical-disk' && !sample.error);
  lines.push('', `全机器物理磁盘样本：${disks.length} 个；读速率 p50/p95 ${number(quantile(disks.map((sample) => sample.readBytesPerSec), 0.5) / 1024 / 1024)} / ${number(quantile(disks.map((sample) => sample.readBytesPerSec), 0.95) / 1024 / 1024)} MiB/s，写速率 p50/p95 ${number(quantile(disks.map((sample) => sample.writeBytesPerSec), 0.5) / 1024 / 1024)} / ${number(quantile(disks.map((sample) => sample.writeBytesPerSec), 0.95) / 1024 / 1024)} MiB/s。逐样本时间在 process-samples.json，可按各 case 时间截取。`, '', '## 复现与原始证据', '', '```powershell', 'node tools/relay-bench/mock-upstream.mjs --port 18100 --tps 50 --ttft-ms 100 --tokens 64', '# 用 tools/relay-fixture 的本地 fixture 命令启动完整 Go 与 Go + Rust 网关。', '# 将当前进程 PID/base URL 写入独立 config，API key 放入配置指定的环境变量。', summary.command, 'node tools/relay-bench/report.mjs <results-directory>', '```', '', 'summary.json 保存机器、分支、mock 实际发射记录、重复运行汇总与配置。每个 case 的 JSON 保存逐请求所有标记到达时间、完整性/usage 检查和错误；CSV 保存逐请求主要指标。process-samples.json 为各进程累计计数与全机器磁盘原始样本。summary.partial.json 保留中途证据。', '', `warm-up 成功：${summary.warmup.every((entry) => entry.requests === entry.completed)}；测量成功：${summary.cases.reduce((sum, entry) => sum + entry.complete, 0)} / ${summary.cases.reduce((sum, entry) => sum + entry.requests, 0)}；测量完成：${Boolean(summary.completedAt)}；采样错误：${summary.samplerErrors || '无'}。`, '', '完整功能等价与全部核心链路 Rust 重写需要额外的功能矩阵验收；此报告只证明本地确定性原生流式文本路径的测量结果，不以模拟协议成功替代真实渠道/计费/安全验收。', '');
  if (summary.postBenchmarkAudit) lines.push('## 测后实际账务审计', '', `审计结果：${JSON.stringify(summary.postBenchmarkAudit)}。审计只读真实 fixture 数据库与所有重启日志，有限钱包/API token 预算、每条消费 usage 与 log charge 守恒均按保存脚本执行。`, '');
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = path.resolve(process.argv[2]);
  const summary = JSON.parse(await fs.readFile(path.join(directory, 'summary.json'), 'utf8'));
  const samples = JSON.parse(await fs.readFile(path.join(directory, 'process-samples.json'), 'utf8'));
  await fs.writeFile(path.join(directory, 'REPORT.md'), generateReport(summary, samples));
}
