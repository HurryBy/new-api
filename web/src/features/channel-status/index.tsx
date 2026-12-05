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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout/components/section-page-layout'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { hasPermission } from '@/lib/admin-permissions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { deleteMonitor, getChannelStatus, runMonitor } from './api'
import { MonitorCard } from './components/monitor-card'
import { MonitorEditor } from './components/monitor-editor'
import type { ChannelMonitor, MonitorConfig } from './types'

export function ChannelStatus() {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user)
  const admin =
    !!user && user.role >= ROLE.ADMIN && hasPermission(user, 'channel', 'read')
  const canManage = admin && hasPermission(user, 'channel', 'operate')
  const [filter, setFilter] = useState('')
  const [editor, setEditor] = useState<MonitorConfig | 'new' | null>(null)
  const [deleting, setDeleting] = useState<ChannelMonitor | null>(null)
  const client = useQueryClient()
  const query = useQuery({
    queryKey: ['channel-status', user?.id, admin],
    queryFn: ({ signal }) => getChannelStatus(admin, signal),
    refetchInterval: (query) =>
      query.state.data?.some((monitor) =>
        ['queued', 'running'].includes(monitor.run_status)
      )
        ? 3000
        : 30000,
  })
  const remove = useMutation({
    mutationFn: deleteMonitor,
    onSuccess: async () => {
      setDeleting(null)
      await client.invalidateQueries({ queryKey: ['channel-status'] })
    },
  })
  const run = useMutation({
    mutationFn: runMonitor,
    onSuccess: async () => {
      toast.success(t('Probe queued'))
      await client.invalidateQueries({ queryKey: ['channel-status'] })
    },
  })
  const monitors =
    query.data?.filter((monitor) =>
      `${monitor.model} ${monitor.display_name}`
        .toLowerCase()
        .includes(filter.toLowerCase())
    ) ?? []

  return (
    <SectionPageLayout stackActionsOnMobile>
      <SectionPageLayout.Title>{t('Channel status')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <Button
          variant='outline'
          size='sm'
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className='size-4' aria-hidden='true' />
          {t('Refresh')}
        </Button>
        {canManage && (
          <Button size='sm' onClick={() => setEditor('new')}>
            <Plus className='size-4' aria-hidden='true' />
            {t('Add channel monitor')}
          </Button>
        )}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='mx-auto max-w-6xl space-y-3 pb-4'>
          <div className='flex flex-col justify-between gap-3 sm:flex-row sm:items-end'>
            <div className='max-w-2xl space-y-2'>
              <p className='text-muted-foreground text-sm leading-relaxed'>
                {t(
                  'See what each model produces and how its fingerprint compares with the expected model.'
                )}
              </p>
              <a
                className='text-muted-foreground text-xs underline underline-offset-4'
                href='https://github.com/Ikaleio/dubias'
                target='_blank'
                rel='noreferrer'
              >
                {t('Fingerprint engine: Dubias · runs locally')}
              </a>
              <p className='text-muted-foreground text-xs leading-relaxed'>
                {t(
                  'Fingerprint rankings compare models in the reference bank and do not prove model identity or capability.'
                )}
              </p>
            </div>
            <Input
              className='sm:w-60'
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder={t('Search models')}
              aria-label={t('Search models')}
            />
          </div>
          {query.isPending && <LoadingState />}
          {query.isError && <ErrorState onRetry={() => void query.refetch()} />}
          {query.isSuccess && !monitors.length && (
            <EmptyState
              title={t('No channel monitors')}
              description={t(
                'Published channel models will appear here after an administrator configures monitoring.'
              )}
            />
          )}
          <div className='grid min-w-0 items-start gap-3 xl:grid-cols-2'>
            {monitors.map((monitor) => (
              <MonitorCard
                key={monitor.id}
                monitor={monitor}
                busy={run.isPending && run.variables === monitor.id}
                onEdit={
                  canManage
                    ? () => setEditor(monitor.config ?? null)
                    : undefined
                }
                onDelete={canManage ? () => setDeleting(monitor) : undefined}
                onRun={canManage ? () => run.mutate(monitor.id) : undefined}
              />
            ))}
          </div>
        </div>
        {editor !== null && (
          <MonitorEditor
            config={editor === 'new' ? undefined : editor}
            onClose={() => setEditor(null)}
          />
        )}
        <ConfirmDialog
          open={deleting !== null}
          onOpenChange={(open) => {
            if (!open) setDeleting(null)
          }}
          title={t('Delete channel monitor')}
          desc={t(
            'This model will be removed from the status page and scheduled probes will stop.'
          )}
          destructive
          isLoading={remove.isPending}
          confirmText={t('Delete')}
          handleConfirm={() => {
            if (deleting) remove.mutate(deleting.id)
          }}
        />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
