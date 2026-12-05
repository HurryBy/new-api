/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { Loader2 } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { pelicanPreview } from '../lib/preview'
import type { ChannelMonitor } from '../types'

type Props = {
  monitor: ChannelMonitor
  onEdit?: () => void
  onDelete?: () => void
  onRun?: () => void
  busy?: boolean
}

export function MonitorCard(props: Props) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const monitor = props.monitor
  const result = monitor.result
  const queued = monitor.run_status === 'queued' || !!props.busy
  const running = monitor.run_status === 'running'
  const probing = monitor.enabled && (queued || running)
  const preview = useMemo(
    () => (result?.pelican_html ? pelicanPreview(result.pelican_html) : ''),
    [result?.pelican_html]
  )
  const checkedAt = result
    ? new Date(result.checked_at * 1000).toLocaleString(locale)
    : t('Not tested yet')
  let verdict = t('Awaiting probe')
  if (!monitor.enabled) verdict = t('Paused')
  else if (running) verdict = t('Probe in progress')
  else if (queued) verdict = t('Queued')
  else if (monitor.run_status === 'interrupted') {
    verdict = t('Probe interrupted')
  } else if (result?.verdict === 'match') verdict = t('Fingerprint matched')
  else if (result?.verdict === 'mismatch') verdict = t('Fingerprint mismatch')
  else if (result) verdict = t('Inconclusive')

  return (
    <Card size='sm' className='min-w-0'>
      <CardHeader>
        <div className='flex flex-wrap items-start justify-between gap-2'>
          <div className='min-w-0'>
            <CardTitle className='break-words'>
              {monitor.display_name}
            </CardTitle>
            <CardDescription className='mt-1 font-mono text-xs break-all'>
              {monitor.model}
            </CardDescription>
          </div>
          <Badge
            variant={
              !probing && result?.verdict === 'mismatch'
                ? 'destructive'
                : 'secondary'
            }
          >
            {probing && (
              <Loader2
                className='size-3 animate-spin motion-reduce:animate-none'
                aria-hidden='true'
              />
            )}
            {verdict}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className='space-y-3'>
        {result?.verdict === 'mismatch' && (
          <Alert variant='destructive'>
            <AlertTitle className='text-xs'>
              {t('This model may have reduced capability')}
            </AlertTitle>
            <AlertDescription className='text-xs break-words'>
              {result.warning ||
                t(
                  'The detected fingerprint does not match the expected model. Consider checking the latest output before use.'
                )}
            </AlertDescription>
          </Alert>
        )}
        <div className='grid min-w-0 gap-3 lg:grid-cols-2'>
          <section
            className='min-w-0 space-y-1.5'
            aria-label={t('Pelican test')}
          >
            <div className='flex items-center justify-between gap-2'>
              <h3 className='text-xs font-medium'>{t('Pelican test')}</h3>
              {result?.pelican_html && (
                <CopyButton
                  size='sm'
                  className='size-6 p-0'
                  value={result.pelican_html}
                  aria-label={t('Copy HTML')}
                />
              )}
            </div>
            {preview ? (
              <iframe
                title={t('Pelican preview for {{model}}', {
                  model: monitor.display_name,
                })}
                srcDoc={preview}
                sandbox=''
                referrerPolicy='no-referrer'
                loading='lazy'
                className='h-44 w-full rounded-lg border bg-white'
              />
            ) : (
              <div className='bg-muted/40 text-muted-foreground flex h-44 items-center justify-center rounded-lg border p-3 text-center text-xs'>
                {t('The next probe will generate a pelican riding a bicycle.')}
              </div>
            )}
            {result?.pelican_error && (
              <p className='text-destructive text-xs' role='status'>
                {t(result.pelican_error)}
              </p>
            )}
          </section>
          <section
            className='min-w-0 space-y-1.5'
            aria-label={t('Model fingerprint')}
          >
            <h3 className='text-xs font-medium'>{t('Model fingerprint')}</h3>
            <p className='text-muted-foreground text-xs break-words'>
              {t('Expected fingerprint contains')}:{' '}
              <span className='text-foreground font-mono'>
                {monitor.expected_fingerprint}
              </span>
            </p>
            {result?.fingerprint?.results.length ? (
              <ol className='space-y-1'>
                {result.fingerprint.results.map((candidate, index) => (
                  <li
                    key={candidate.model}
                    className='bg-muted/40 flex min-w-0 items-center gap-2 rounded-md px-2 py-1'
                  >
                    <span className='text-muted-foreground font-mono text-xs'>
                      {formatNumber(index + 1, locale)}
                    </span>
                    <span className='min-w-0 flex-1 text-xs break-words'>
                      {candidate.display_name}
                    </span>
                    <span className='shrink-0 font-mono text-xs'>
                      {candidate.probability === null
                        ? '—'
                        : `${formatNumber(candidate.probability * 100, locale)}%`}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className='text-muted-foreground py-4 text-xs'>
                {result
                  ? t('No reliable fingerprint result')
                  : t('Not tested yet')}
              </p>
            )}
            {result?.fingerprint_error && (
              <p className='text-destructive text-xs' role='status'>
                {t(result.fingerprint_error)}
              </p>
            )}
            {result?.data_built_at && (
              <p className='text-muted-foreground text-xs'>
                {t('Fingerprint data')}:{' '}
                {new Date(result.data_built_at).toLocaleDateString(locale)}
              </p>
            )}
          </section>
        </div>
      </CardContent>
      <CardFooter className='flex-wrap justify-between gap-2'>
        <div className='text-muted-foreground space-y-1 text-xs'>
          <p>
            {t('Last probe')}: {checkedAt}
          </p>
          <p>
            {t('Every {{minutes}} minutes', {
              minutes: formatNumber(monitor.interval_minutes, locale),
            })}
            {probing && ` · ${running ? t('Probe in progress') : t('Queued')}`}
            {monitor.enabled &&
              !probing &&
              ` · ${t('Next probe')}: ${monitor.next_run_at ? new Date(monitor.next_run_at * 1000).toLocaleString(locale) : t('Queued')}`}
          </p>
        </div>
        {props.onEdit && (
          <div className='flex flex-wrap gap-1.5'>
            <Button
              size='sm'
              variant='outline'
              onClick={props.onRun}
              disabled={probing || !monitor.enabled}
              aria-busy={probing}
            >
              {probing ? verdict : t('Probe now')}
            </Button>
            <Button size='sm' variant='outline' onClick={props.onEdit}>
              {t('Edit')}
            </Button>
            <Button size='sm' variant='ghost' onClick={props.onDelete}>
              {t('Delete')}
            </Button>
          </div>
        )}
      </CardFooter>
    </Card>
  )
}
