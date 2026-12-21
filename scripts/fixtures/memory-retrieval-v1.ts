// Synthetic hold-out fixture. IDs identify relevance judgments, never user data.
export const memoryRetrievalDataset = {
  version: 'memory-retrieval-v1',
  memories: [
    ['m01', 'The bicycle rear tire has a puncture. Replace the inner tube before the next ride.'],
    ['m02', 'The sourdough starter needs feeding with flour and water every evening.'],
    ['m03', 'The billing service issues refunds to the original payment method within five business days.'],
    ['m04', 'The staging database backup runs at 02:00 UTC every Sunday.'],
    ['m05', 'Maya prefers concise written status reports with a short list of decisions.'],
    ['m06', 'The production API rotates signing keys every ninety days.'],
    ['m07', 'The greenhouse tomatoes require drip irrigation twice each week.'],
    ['m08', 'The conference room projector accepts HDMI input through the wall adapter.'],
    ['m09', 'Customer exports use UTF-8 CSV with a header row and comma separators.'],
    ['m10', 'The mobile release is distributed through the internal testing channel first.'],
    ['m11', 'The office elevator is unavailable during maintenance on Friday morning.'],
    ['m12', 'Incident reports must include a timeline, impact assessment and follow-up owner.'],
    ['m13', 'The finance team reconciles expense receipts on the last working day of each month.'],
    ['m14', 'The documentation site deploys from the docs branch after link validation passes.'],
    ['m15', 'The kitchen coffee grinder uses a medium setting for filter coffee.'],
    ['m16', 'The support hotline operates from 09:00 to 17:00 on weekdays.'],
    ['m17', 'The monitoring dashboard alerts when queue latency exceeds thirty seconds.'],
    ['m18', 'The design team uses a dark blue accent for the customer portal.']
  ],
  queries: [
    ['q01', 'How do I fix a flat bike wheel?', ['m01']],
    ['q02', 'When should I refresh the bread culture?', ['m02']],
    ['q03', 'How long do customers wait to get their money back?', ['m03']],
    ['q04', 'When is the staging database backup?', ['m04']],
    ['q05', 'What style of updates does Maya like?', ['m05']],
    ['q06', 'How often are production signing keys rotated?', ['m06']],
    ['q07', 'How frequently should the greenhouse crops be watered?', ['m07']],
    ['q08', 'What connector do I need for the meeting room display?', ['m08']],
    ['q09', 'What format are customer spreadsheet downloads?', ['m09']],
    ['q10', 'Where does the first mobile build go for testers?', ['m10']],
    ['q11', 'Can I use the lift on Friday morning?', ['m11']],
    ['q12', 'What information belongs in an outage report?', ['m12']],
    ['q13', 'When does finance match receipts to expenses?', ['m13']],
    ['q14', 'What must pass before publishing documentation?', ['m14']],
    ['q15', 'Which grind setting is used for pour over?', ['m15']],
    ['q16', 'When can I call customer support?', ['m16']],
    ['q17', 'What queue delay triggers an alert?', ['m17']],
    ['q18', 'What accent color does the portal use?', ['m18']]
  ]
} satisfies { version: string; memories: string[][]; queries: [string, string, string[]][] };
