/* Canonical seating dataset for HU PAN (Agent B domain).
   Transcribed from the restaurant's four seating charts (2026-12-30 reply):
   75 tables, 342-353 seats, 7 zones. Ids, floors, zones, types, capacity
   ranges, minimum spends and deposits are business facts; posX/posY are a
   schematic zone grid (percent of the floor canvas) for the interactive
   floor plan, not surveyed coordinates.
   T59 is a hall table (not a private room): minimum spend applies, its
   deposit exception is still unconfirmed, so deposit stays null.
   Terrace tables never carry private-room policies. */
export const ZONE_LABELS={"GF_HALL":["一楼大厅","GF Hall"],"GF_JAPANESE_COUNTER":["一楼日料吧台","GF Japanese Counter"],"GF_TERRACE":["一楼露台","GF Terrace"],"FF_HALL":["二楼大厅","FF Hall"],"FF_BAR_COUNTER":["二楼吧台","FF Bar Counter"],"FF_PRIVATE_ROOM":["二楼包厢","Private Rooms"],"FF_TERRACE":["二楼露台","FF Terrace"]};
export const SEATING_TABLES=[
 {id:'T1',floor:1,zone:'GF_HALL',type:'hall',capacityMin:2,capacityMax:2,posX:8.3,posY:13.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T2',floor:1,zone:'GF_HALL',type:'hall',capacityMin:2,capacityMax:2,posX:18.8,posY:13.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T3',floor:1,zone:'GF_HALL',type:'hall',capacityMin:4,capacityMax:4,posX:29.3,posY:13.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T4',floor:1,zone:'GF_HALL',type:'hall',capacityMin:4,capacityMax:4,posX:39.8,posY:13.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T5',floor:1,zone:'GF_HALL',type:'hall',capacityMin:4,capacityMax:4,posX:8.3,posY:25,minSpendAed:null,depositAed:null,note:""},
 {id:'T6',floor:1,zone:'GF_HALL',type:'hall',capacityMin:6,capacityMax:6,posX:18.8,posY:25,minSpendAed:null,depositAed:null,note:""},
 {id:'T7',floor:1,zone:'GF_HALL',type:'hall',capacityMin:8,capacityMax:8,posX:29.3,posY:25,minSpendAed:null,depositAed:null,note:""},
 {id:'T8',floor:1,zone:'GF_HALL',type:'hall',capacityMin:4,capacityMax:4,posX:39.8,posY:25,minSpendAed:null,depositAed:null,note:""},
 {id:'T9',floor:1,zone:'GF_HALL',type:'hall',capacityMin:4,capacityMax:4,posX:8.3,posY:36.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T10',floor:1,zone:'GF_HALL',type:'hall',capacityMin:4,capacityMax:4,posX:18.8,posY:36.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T11',floor:1,zone:'GF_HALL',type:'hall',capacityMin:4,capacityMax:4,posX:29.3,posY:36.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T13',floor:1,zone:'GF_JAPANESE_COUNTER',type:'counter',capacityMin:4,capacityMax:4,posX:65,posY:15,minSpendAed:null,depositAed:null,note:""},
 {id:'T14',floor:1,zone:'GF_JAPANESE_COUNTER',type:'counter',capacityMin:4,capacityMax:4,posX:85,posY:15,minSpendAed:null,depositAed:null,note:""},
 {id:'T21',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:8,capacityMax:8,posX:10.8,posY:61.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T22',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:26.5,posY:61.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T23',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:42.2,posY:61.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T24',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:2,capacityMax:2,posX:57.8,posY:61.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T25',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:73.5,posY:61.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T26',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:2,capacityMax:2,posX:89.2,posY:61.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T27',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:8,capacityMax:8,posX:10.8,posY:75,minSpendAed:null,depositAed:null,note:""},
 {id:'T28',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:2,capacityMax:2,posX:26.5,posY:75,minSpendAed:null,depositAed:null,note:""},
 {id:'T29',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:2,capacityMax:2,posX:42.2,posY:75,minSpendAed:null,depositAed:null,note:""},
 {id:'T30',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:57.8,posY:75,minSpendAed:null,depositAed:null,note:""},
 {id:'T31',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:73.5,posY:75,minSpendAed:null,depositAed:null,note:""},
 {id:'T32',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:89.2,posY:75,minSpendAed:null,depositAed:null,note:""},
 {id:'T33',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:6,capacityMax:6,posX:10.8,posY:88.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T34',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:6,capacityMax:6,posX:26.5,posY:88.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T35',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:42.2,posY:88.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T36',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:57.8,posY:88.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T37',floor:1,zone:'GF_TERRACE',type:'terrace',capacityMin:8,capacityMax:8,posX:73.5,posY:88.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T51',floor:2,zone:'FF_HALL',type:'hall',capacityMin:2,capacityMax:2,posX:8.8,posY:13.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T52',floor:2,zone:'FF_HALL',type:'hall',capacityMin:2,capacityMax:2,posX:20.5,posY:13.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T53',floor:2,zone:'FF_HALL',type:'hall',capacityMin:4,capacityMax:4,posX:32.2,posY:13.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T54',floor:2,zone:'FF_HALL',type:'hall',capacityMin:4,capacityMax:4,posX:8.8,posY:24,minSpendAed:null,depositAed:null,note:""},
 {id:'T55',floor:2,zone:'FF_HALL',type:'hall',capacityMin:4,capacityMax:4,posX:20.5,posY:24,minSpendAed:null,depositAed:null,note:""},
 {id:'T56',floor:2,zone:'FF_HALL',type:'hall',capacityMin:6,capacityMax:6,posX:32.2,posY:24,minSpendAed:null,depositAed:null,note:""},
 {id:'T57',floor:2,zone:'FF_HALL',type:'hall',capacityMin:8,capacityMax:8,posX:8.8,posY:34.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T58',floor:2,zone:'FF_HALL',type:'hall',capacityMin:4,capacityMax:4,posX:20.5,posY:34.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T59',floor:2,zone:'FF_HALL',type:'hall',capacityMin:12,capacityMax:15,posX:32.2,posY:34.7,minSpendAed:6000,depositAed:null,note:"Non-VIP deposit exception to confirm"},
 {id:'T90',floor:2,zone:'FF_BAR_COUNTER',type:'counter',capacityMin:4,capacityMax:4,posX:11.8,posY:56,minSpendAed:null,depositAed:null,note:""},
 {id:'T91',floor:2,zone:'FF_BAR_COUNTER',type:'counter',capacityMin:4,capacityMax:4,posX:29.3,posY:56,minSpendAed:null,depositAed:null,note:""},
 {id:'VIP-1',floor:2,zone:'FF_PRIVATE_ROOM',type:'private_room',capacityMin:12,capacityMax:16,posX:60.3,posY:16,minSpendAed:6000,depositAed:1000,note:"Deposit non-refundable once paid (finalized 2026-12-31)"},
 {id:'VIP-2',floor:2,zone:'FF_PRIVATE_ROOM',type:'private_room',capacityMin:6,capacityMax:8,posX:84.8,posY:16,minSpendAed:3000,depositAed:500,note:"Deposit non-refundable once paid (finalized 2026-12-31)"},
 {id:'VIP-3',floor:2,zone:'FF_PRIVATE_ROOM',type:'private_room',capacityMin:6,capacityMax:8,posX:60.3,posY:32,minSpendAed:3000,depositAed:500,note:"Deposit non-refundable once paid (finalized 2026-12-31)"},
 {id:'VIP-4',floor:2,zone:'FF_PRIVATE_ROOM',type:'private_room',capacityMin:4,capacityMax:4,posX:84.8,posY:32,minSpendAed:1500,depositAed:500,note:"Deposit non-refundable once paid (finalized 2026-12-31)"},
 {id:'T60',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:8,capacityMax:8,posX:7.7,posY:74.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T61',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:17.1,posY:74.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T62',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:6,capacityMax:6,posX:26.5,posY:74.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T63',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:6,capacityMax:6,posX:35.9,posY:74.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T64',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:6,capacityMax:6,posX:45.3,posY:74.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T65',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:54.7,posY:74.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T66',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:64.1,posY:74.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T67',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:73.5,posY:74.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T68',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:82.9,posY:74.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T69',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:92.3,posY:74.3,minSpendAed:null,depositAed:null,note:""},
 {id:'T70',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:7.7,posY:83,minSpendAed:null,depositAed:null,note:""},
 {id:'T71',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:17.1,posY:83,minSpendAed:null,depositAed:null,note:""},
 {id:'T72',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:26.5,posY:83,minSpendAed:null,depositAed:null,note:""},
 {id:'T73',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:8,capacityMax:8,posX:35.9,posY:83,minSpendAed:null,depositAed:null,note:""},
 {id:'T74',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:45.3,posY:83,minSpendAed:null,depositAed:null,note:""},
 {id:'T75',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:54.7,posY:83,minSpendAed:null,depositAed:null,note:""},
 {id:'T76',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:64.1,posY:83,minSpendAed:null,depositAed:null,note:""},
 {id:'T77',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:73.5,posY:83,minSpendAed:null,depositAed:null,note:""},
 {id:'T78',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:82.9,posY:83,minSpendAed:null,depositAed:null,note:""},
 {id:'T79',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:92.3,posY:83,minSpendAed:null,depositAed:null,note:""},
 {id:'T80',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:7.7,posY:91.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T81',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:17.1,posY:91.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T82',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:26.5,posY:91.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T83',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:35.9,posY:91.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T84',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:4,capacityMax:4,posX:45.3,posY:91.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T85',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:2,capacityMax:2,posX:54.7,posY:91.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T86',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:2,capacityMax:2,posX:64.1,posY:91.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T87',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:2,capacityMax:2,posX:73.5,posY:91.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T88',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:2,capacityMax:2,posX:82.9,posY:91.7,minSpendAed:null,depositAed:null,note:""},
 {id:'T89',floor:2,zone:'FF_TERRACE',type:'terrace',capacityMin:8,capacityMax:8,posX:92.3,posY:91.7,minSpendAed:null,depositAed:null,note:""}
];
/* Policies seeded by import for tables whose CSV row carries money rules.
   Amounts are confirmed business facts. Forfeiture was finalized by Beta on
   2026-12-31: a collectable deposit, once paid, is non-refundable - the
   guest cannot cancel it back and a guest-side cancellation/no-show
   forfeits it in full ('non_refundable'). The rule is still only a record:
   no code path auto-charges or auto-forfeits; deposits are collected
   offline / via POS and registered by settlement. T59 carries no deposit
   (its exception was never confirmed), so nothing is collectable there. */
export const SEATING_POLICY_NOTES={
 'VIP-1':'Deposit non-refundable once paid (finalized 2026-12-31)',
 'VIP-2':'Deposit non-refundable once paid (finalized 2026-12-31)',
 'VIP-3':'Deposit non-refundable once paid (finalized 2026-12-31)',
 'VIP-4':'Deposit non-refundable once paid (finalized 2026-12-31)',
 'T59':'Non-VIP deposit exception to confirm'
};
