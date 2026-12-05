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
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import dayjs from '@/lib/dayjs'

import { getMonitorChannels, saveMonitor } from '../api'
import type { MonitorConfig } from '../types'

const schema = z.object({
  channel_id: z
    .number({ error: 'Invalid monitor configuration' })
    .int({ error: 'Invalid monitor configuration' })
    .positive({ error: 'Select a model configured on this channel' }),
  model: z
    .string()
    .trim()
    .min(1, 'Select a model configured on this channel')
    .max(180, 'Invalid monitor configuration'),
  display_name: z
    .string()
    .trim()
    .min(1, 'Invalid monitor configuration')
    .max(191, 'Invalid monitor configuration'),
  interval_minutes: z
    .number({ error: 'Invalid monitor configuration' })
    .int({ error: 'Invalid monitor configuration' })
    .min(5, 'Invalid monitor configuration')
    .max(10080, 'Invalid monitor configuration'),
  start_at: z
    .string()
    .refine(
      (value) =>
        !value ||
        (Number.isFinite(Date.parse(value)) &&
          Date.parse(value) <= Date.now() + 365 * 86400000),
      'Invalid monitor configuration'
    ),
  expected_fingerprint: z
    .string()
    .trim()
    .min(1, 'Invalid monitor configuration')
    .max(191, 'Invalid monitor configuration'),
  warning_text: z.string().trim().max(2000, 'Invalid monitor configuration'),
  enabled: z.boolean(),
})
type Values = z.infer<typeof schema>

export function MonitorEditor(props: {
  config?: MonitorConfig
  onClose: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const channels = useQuery({
    queryKey: ['channel-monitor-options'],
    queryFn: ({ signal }) => getMonitorChannels(signal),
  })
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      channel_id: props.config?.channel_id ?? 0,
      model: props.config?.model ?? '',
      display_name: props.config?.display_name ?? '',
      interval_minutes: props.config?.interval_minutes ?? 60,
      start_at: props.config?.next_run_at
        ? dayjs.unix(props.config.next_run_at).format('YYYY-MM-DDTHH:mm')
        : '',
      expected_fingerprint: props.config?.expected_fingerprint ?? '',
      warning_text: props.config?.warning_text ?? '',
      enabled: props.config?.enabled ?? true,
    },
  })
  const channelId = form.watch('channel_id')
  const selected = channels.data?.find((channel) => channel.id === channelId)
  const mutation = useMutation({
    mutationFn: (values: Values) =>
      saveMonitor({
        id: props.config?.id ?? 0,
        revision: props.config?.revision ?? 0,
        channel_id: values.channel_id,
        model: values.model,
        display_name: values.display_name,
        interval_minutes: values.interval_minutes,
        enabled: values.enabled,
        next_run_at: values.start_at
          ? Math.floor(Date.parse(values.start_at) / 1000)
          : 0,
        expected_fingerprint: values.expected_fingerprint,
        warning_text: values.warning_text,
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['channel-status'] })
      toast.success(t('Saved successfully'))
      props.onClose()
    },
  })

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) props.onClose()
      }}
      title={t(props.config ? 'Edit channel monitor' : 'Add channel monitor')}
      description={t(
        'Choose a channel and model to publish scheduled probe results.'
      )}
    >
      {channels.isPending && <LoadingState />}
      {channels.isError && (
        <ErrorState onRetry={() => void channels.refetch()} />
      )}
      {channels.data && (
        <Form {...form}>
          <form
            className='space-y-4'
            onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          >
            <Alert>
              <AlertDescription>
                {t(
                  'Each probe sends one pelican request and three fingerprint requests to the selected channel. Upstream usage may incur costs.'
                )}
              </AlertDescription>
            </Alert>
            <div className='grid min-w-0 gap-4 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='channel_id'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Channel')}</FormLabel>
                    <FormControl>
                      <Combobox
                        value={field.value ? String(field.value) : ''}
                        options={channels.data.map((channel) => ({
                          value: String(channel.id),
                          label: `${channel.id} · ${channel.name}`,
                        }))}
                        onValueChange={(value) => {
                          field.onChange(Number(value))
                          form.setValue('model', '')
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='model'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Model')}</FormLabel>
                    <FormControl>
                      <Combobox
                        value={field.value}
                        disabled={!selected}
                        options={(
                          selected?.models.split(',').filter(Boolean) ?? []
                        ).map((value) => ({ value, label: value }))}
                        onValueChange={(value) => {
                          field.onChange(value ?? '')
                          if (!form.getValues('display_name')) {
                            form.setValue('display_name', value ?? '')
                          }
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='display_name'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Public display name')}</FormLabel>
                    <FormControl>
                      <Input {...field} maxLength={191} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='expected_fingerprint'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Expected fingerprint contains')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        maxLength={191}
                        placeholder='claude / gpt / gemini'
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='interval_minutes'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Probe interval (minutes)')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        type='number'
                        min={5}
                        max={10080}
                        onChange={(event) =>
                          field.onChange(event.target.valueAsNumber)
                        }
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='start_at'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('First probe time (local time)')}</FormLabel>
                    <FormControl>
                      <Input {...field} type='datetime-local' />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Leave the first probe time empty to start soon. Matching checks whether the top fingerprint name contains the expected text, ignoring case.'
              )}
            </p>
            <FormField
              control={form.control}
              name='warning_text'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Mismatch warning text')}</FormLabel>
                  <FormControl>
                    <Textarea
                      {...field}
                      maxLength={2000}
                      placeholder={t('This model may have reduced capability')}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='enabled'
              render={({ field }) => (
                <FormItem className='flex items-center justify-between gap-3'>
                  <FormLabel>{t('Publish and enable probes')}</FormLabel>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className='flex justify-end gap-2'>
              <Button
                type='button'
                variant='outline'
                onClick={props.onClose}
                disabled={mutation.isPending}
              >
                {t('Cancel')}
              </Button>
              <Button type='submit' disabled={mutation.isPending}>
                {t('Save')}
              </Button>
            </div>
          </form>
        </Form>
      )}
    </Dialog>
  )
}
