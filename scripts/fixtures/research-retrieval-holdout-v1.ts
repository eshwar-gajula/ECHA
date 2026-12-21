/** Synthetic immutable snapshots and relevance judgments. No user data or network. */
export const researchRetrievalHoldout = {
  version: 'research-retrieval-holdout-v1',
  projects: {
    north: [
      ['n01', 'Orchard irrigation', 'Orchard irrigation runs every Tuesday. Watering is suspended during frost.'],
      ['n02', 'Battery storage', 'Battery storage efficiency is 91 percent. Measurements exclude inverter losses.'],
      ['n03', 'Solar inverter', 'Solar inverter efficiency is 97 percent. The value applies at rated load.'],
      ['n04', 'Café access', 'Café access is available on weekdays. Weekend access requires a reservation.'],
      ['n05', 'Latency test', 'Latency is 24 milliseconds. The test uses a local network.'],
      ['n06', 'Reliability test', 'Reliability is 99.9 percent. The test excludes scheduled maintenance.'],
      ['n07', 'Battery shipping', 'Battery shipping labels are printed every Monday.'],
      ['n08', 'Corporate notices', 'Corporate latencyless shipping notices are archived annually.']
    ],
    south: [
      ['s01', 'Orchard irrigation', 'Orchard irrigation runs every Friday. Watering is suspended during drought.'],
      ['s02', 'Battery storage', 'Battery storage efficiency is 84 percent. Measurements include inverter losses.'],
      ['s03', 'Solar inverter', 'Solar inverter efficiency is 93 percent. The value applies at low load.'],
      ['s04', 'Café access', 'Café access requires a weekend reservation. Weekday access is restricted.']
    ]
  },
  queries: [
    ['q01', 'north', 'orchard irrigation Tuesday', ['n01']],
    ['q02', 'south', 'orchard irrigation Friday', ['s01']],
    ['q03', 'north', 'battery storage efficiency losses', ['n02']],
    ['q04', 'north', 'solar inverter efficiency rated load', ['n03']],
    ['q05', 'south', 'solar inverter low load', ['s03']],
    ['q06', 'north', 'cafe\u0301 access weekdays', ['n04']],
    ['q07', 'north', 'latency local network', ['n05']],
    ['q08', 'north', 'reliability scheduled maintenance', ['n06']],
    ['q09', 'north', 'battery storage and solar inverter efficiency', ['n02', 'n03']],
    ['q10', 'south', 'battery storage inverter losses', ['s02']]
  ],
  negatives: [
    ['absent', 'north', 'volcanic basalt spectroscopy'],
    ['substring', 'north', 'corporationist latencylessness'],
    ['foreign-only', 'south', 'scheduled maintenance']
  ]
} satisfies { version: string; projects: Record<string, string[][]>; queries: [string, string, string, string[]][];
  negatives: [string, string, string][] };
