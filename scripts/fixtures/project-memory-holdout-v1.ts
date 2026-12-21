/** Synthetic, independently scoped memories and relevance judgments. No user data. */
export const projectMemoryHoldout = {
  version: 'project-memory-holdout-v1',
  projects: {
    atlas: [
      ['a01', 'Atlas database backups run every Sunday at 02:00 UTC.'],
      ['a02', 'Atlas signing keys rotate every ninety days.'],
      ['a03', 'Atlas refunds return to the original payment method within five business days.'],
      ['a04', 'Atlas release builds first go to the internal testing channel.'],
      ['a05', 'Atlas incident reports include a timeline and a follow-up owner.'],
      ['a06', 'Atlas support operates from 09:00 to 17:00 on weekdays.'],
      ['a07', 'Atlas staging database backups retain seven daily snapshots.'],
      ['a08', 'Atlas design uses a dark blue accent for the customer portal.']
    ],
    beacon: [
      ['b01', 'Beacon database backups run every Friday at 19:00 UTC.'],
      ['b02', 'Beacon signing keys rotate every thirty days.'],
      ['b03', 'Beacon refunds return as account credit within two business days.'],
      ['b04', 'Beacon release builds go directly to the public channel.'],
      ['b05', 'Beacon incident reports include an impact assessment and timeline.'],
      ['b06', 'Beacon support operates around the clock.']
    ]
  },
  queries: [
    ['q01', 'atlas', 'When do Atlas database backups run?', ['a01']],
    ['q02', 'beacon', 'When do Beacon database backups run?', ['b01']],
    ['q03', 'atlas', 'How often do Atlas signing keys rotate?', ['a02']],
    ['q04', 'beacon', 'How often do Beacon signing keys rotate?', ['b02']],
    ['q05', 'atlas', 'Where are Atlas refunds sent and how long do they take?', ['a03']],
    ['q06', 'beacon', 'Where are Beacon refunds sent and how long do they take?', ['b03']],
    ['q07', 'atlas', 'Atlas staging database backup retention snapshots', ['a07']],
    ['q08', 'atlas', 'Atlas incident report timeline and owner', ['a05']],
    ['q09', 'beacon', 'Beacon incident report impact timeline', ['b05']],
    ['q10', 'atlas', 'Atlas release testing channel', ['a04']],
    ['q11', 'beacon', 'Beacon release public channel', ['b04']],
    ['q12', 'atlas', 'Atlas support operating weekdays', ['a06']]
  ]
} satisfies { version: string; projects: Record<string, string[][]>; queries: [string, string, string, string[]][] };
