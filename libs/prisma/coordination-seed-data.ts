/**
 * ค่าตั้งต้นของ Call log และ Ticket จากไฟล์ Excel ของทีม CRM (28 ธ.ค. 2569).
 * `hours: null` = สองชีตให้เวลาไม่ตรงกัน รอทีม CRM เลือก (9 รายการ).
 * เบอร์ศูนย์บริการที่ต่อท้ายชื่อ Work Log ในไฟล์ต้นฉบับถูกตัดออก.
 */
/** ข้อสุดท้าย (Cancel Mail) ปิดได้โดยไม่ต้องลงผล. */
export const CALL_LOG_TYPES = [
  'Incident แจ้งปัญหาการใช้บริการ',
  'Service Request ขอดำเนินการ / เปลี่ยนแปลงการใช้บริการ',
  'Enquiry สอบถามข้อมูลต่าง ๆ',
  'Request Block / UnBlock / ตรวจสอบช่องทาง Block',
  'Summary Daily / Weekly / Monthly Report',
  'Outbound โทรออกหาลูกค้า',
  'Welcome แนะนำบริการให้ลูกค้า',
  'Customer Relationship การสร้างความสัมพันธ์กับลูกค้า',
  'Visit Customer การเยี่ยมเยียนลูกค้า',
  'Up Sales By CRM เพิ่มยอดให้องค์กร',
  'Transfer โอนลูกค้าไปยังแผนกต่าง ๆ',
  'Complaint ร้องเรียนการให้บริการต่าง ๆ',
  'Cancel Mail To CallLog เนื่องจากปลายทางส่ง Mail ซ้ำ และหรือ Mail ที่ไม่ต้องดำเนินการใด ๆ',
] as const;

export const CHANNELS = [
  'Direct Call',
  'Email',
  'Line',
  'Internal',
  'Facebook',
] as const;

export const PRIORITIES = ['Critical', 'Major', 'Minor', 'Normal'] as const;

export const SOLUTION_TYPES = [
  'ชุมสาย เช่น การ์ดเสีย , ไฟฟ้าดับ , ระบบชุมสายขัดข้อง',
  'สื่อสัญญาณ เช่น ข้ดข้อง อุปกรณ์ปลายทางมีปัญหา',
  'ตอนนอก เช่น สายเคเบิ้ลขาด',
  'เกิดจากไฟฟ้าดับ ฝั่งCustomer',
  'Customer เช่น ตู้PABXมีปัญหา , สายเคเบิ้ลภายในขาด , อุปกรณ์ปลายทางลูกค้าขัดข้อง',
] as const;

export const WORK_LOG_TYPES = [
  'Other (Specific if any)',
  'ประสาน 3BB และรอผลตอบกลับ',
  'ประสาน TOT PSTN + FTTX + ADSL , Leased Line Internet + MPLS , SIP Trunk +ISDN PRI (E1) และรอผลตอบกลับ',
  'ประสาน Symphony และรอผลตอบกลับ',
  'ประสาน JasTel และรอผลตอบกลับ',
  'ประสาน interlink และรอผลตอบกลับ',
  'ประสาน AIS FTTX , MPLS และรอผลตอบกลับ',
  'ประสาน Dtac และรอผลตอบกลับ',
  'ประสาน Customer และรอผลตอบกลับ',
  'ประสาน Internal และรอผลตอบกลับ',
  'ประสาน Cat และรอผลตอบกลับ',
  'ประสาน True และรอผลตอบกลับ',
] as const;

/** [ชื่อ, คำอธิบาย, เปิดใช้] — แถวที่ปิดคือสีแดงใน Excel. */
export const CAUSES: readonly [string, string, boolean][] = [
  ['Service Provider NT', 'ผู้ให้บริการ บริษัท โทรคมนาคมแห่งชาติ จำกัด', true],
  [
    'Service Provider 3BB',
    'ผู้ให้บริการ บริษัท ทริปเปิลที อินเทอร์เน็ต จำกัด',
    true,
  ],
  [
    'Service Provider AIS',
    'ผู้ให้บริการ บริษัท แอดวานซ์ อินโฟร์ เซอร์วิส จำกัด (มหาชน)',
    true,
  ],
  [
    'Service Provider True',
    'ผู้ให้บริการ บริษัท ทรู คอร์ปอเรชั่น จำกัด (มหาชน)',
    true,
  ],
  [
    'Service Provider Symphony',
    'ผู้ให้บริการ บริษัท ซิมโฟนี่ คอมมูนิเคชั่น จำกัด (มหาชน)',
    true,
  ],
  [
    'Service Provider interlink',
    'ผู้ให้บริการ บริษัท อินเตอร์ลิ้งค์ คอมมิวนิเคชั่น จำกัด (มหาชน)',
    true,
  ],
  [
    'Service Provider JasTel',
    'ผู้ให้บริการ บริษัท จัสเทล เน็ทเวิร์ค จำกัด',
    true,
  ],
  [
    'Service Provider Dtac',
    'ผู้ให้บริการ บริษัท โทเทิ่ล แอ็คเซ็ส คอมมูนิเคชั่น จำกัด',
    true,
  ],
  ['Network OSD', 'ผู้ให้บริการ บริษัท โอ เอส ดี จำกัด', true],
  ['Hardware OSD', 'ผู้ให้บริการ บริษัท โอ เอส ดี จำกัด', true],
  ['Software OSD', 'ผู้ให้บริการ บริษัท โอ เอส ดี จำกัด', true],
  ['System OSD', 'ผู้ให้บริการ บริษัท โอ เอส ดี จำกัด', true],
  [
    'Customer Error',
    'เกิดข้อผิดพลาด, ความผิดพลาด, ค่าผิดพลาด, จากทางผู้ใช้บริการ',
    false,
  ],
  ['Network Customer', 'เน็ตเวิร์ค ของลูกค้า', true],
  ['System Customer', 'ซิสเต็ม ของลูกค้า', true],
];

export const SUB_STATUSES: Readonly<Record<string, readonly string[]>> = {
  in_progress: [
    'วิเคราะห์ปัญหา / ดำเนินการแก้ไขปัญหา',
    'อยู่ระหว่างดำเนินการเปลี่ยนแปลง / อยู่ระหว่างดำเนินการตามที่ Customer ระบุวัน',
    'Pre-Sale รับงาน Requirements / ออกแบบ Solution',
    'Re-Check ผลการแก้ไขอีกครั้ง เนื่องจากลูกค้าพบว่ายังไม่สามารถใช้งานได้',
  ],
  cancelled: [
    'Cancel Ticket By Customer',
    'Cancel Ticket By Engineer',
    'Cancel Ticket By Business Support',
    'Cancel Ticket By Pre-Sale',
    'Cancel Ticket By Sales Consultant',
  ],
  on_hold: [
    'ดำเนินการแก้ไขเรียบร้อยแล้ว รอทาง User ทดสอบการใช้งาน',
    'OSD Proposed Solution (เสนอแนวทางแก้ไข)',
  ],
  finished: [
    'Closed Ticket By Engineer',
    'Cancel Ticket By Engineer',
    'Closed Ticket By CRM',
    'Cancel Ticket By Customer',
    'Closed Ticket By Pre-Sale',
    'Engineer รอเคลียค่าใช้จ่าย Expense / Income กับทีมบัญชี',
    'Engineer รอคืนอุปกรณ์ที่ยืม',
    'ประสานงานส่งซ่อมในระยะการรับประกัน',
    'ประสานงานส่งซ่อมอยู่นอกระยะการรับประกัน',
  ],
  completed: [
    'Closed Ticket By CRM',
    'Closed Ticket By Business Support',
    'Closed Ticket By Sales Consultant',
    'Cancel Ticket By Customer',
    'Cancel Ticket By Business Support',
    'Cancel Ticket By Sales Consultant',
    'Cancel Ticket By CRM',
  ],
};

export interface JobTypeSeed {
  name: string;
  requestTypes: string[];
  priorities: string[];
  hours: number | null;
  coverage: '24' | '8';
}

/** เวลาทำการ 8 ชั่วโมง = 1 วันทำการ. */
export const JOB_TYPES: readonly JobTypeSeed[] = [
  {
    name: 'Repair: แก้ไขปัญหา (4 Hours)',
    requestTypes: ['Incident'],
    priorities: ['Critical'],
    hours: 4,
    coverage: '24',
  },
  {
    name: 'Repair: แก้ไขปัญหา (6 Hours)',
    requestTypes: ['Incident'],
    priorities: ['Critical', 'Major'],
    hours: 6,
    coverage: '24',
  },
  {
    name: 'Repair: แก้ไขปัญหา (12 Hours)',
    requestTypes: ['Incident'],
    priorities: ['Major'],
    hours: 12,
    coverage: '24',
  },
  {
    name: 'Repair: แก้ไขปัญหา (24 Hours)',
    requestTypes: ['Incident'],
    priorities: ['Critical', 'Minor'],
    hours: 24,
    coverage: '24',
  },
  {
    name: 'Repair: แก้ไขปัญหา (>24 Hours)',
    requestTypes: ['Incident'],
    priorities: ['Major', 'Minor'],
    hours: 48,
    coverage: '24',
  },
  {
    name: 'Installation: ดำเนินการติดตั้ง',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: null,
    coverage: '8',
  },
  {
    name: 'Survey: ร้องขอให้ดำเนินการสำรวจและประเมินงาน',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: 16,
    coverage: '8',
  },
  {
    name: 'Meeting & Training : ร้องขอให้ประชุมหรืออบรม',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: null,
    coverage: '8',
  },
  {
    name: 'Demo / POC: ร้องขอให้ดำเนินการสาธิตสินค้า',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: null,
    coverage: '8',
  },
  {
    name: 'Service Termination : ยกเลิกบริการ',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: 24,
    coverage: '8',
  },
  {
    name: 'Enquiry: สอบถาม',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: 24,
    coverage: '8',
  },
  {
    name: 'SCR –Normal Change: ดำเนินการภายใต้ Normal Change',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: 24,
    coverage: '8',
  },
  {
    name: 'SCR –StandardChange: ดำเนินการภายใต้ Standard Change (out of scope)',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: 40,
    coverage: '8',
  },
  {
    name: 'Pre-Sale: ร้องขอ Pre-sale',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: 24,
    coverage: '8',
  },
  {
    name: 'Contract : การติดตามสัญญา',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: null,
    coverage: '8',
  },
  {
    name: 'Report Summary Daily / Weekly / Monthly',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: 40,
    coverage: '8',
  },
  {
    name: 'Service Change: พิจารณาค่าบริการ ,พิจารณาค่าใช้จ่าย',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: null,
    coverage: '8',
  },
  {
    name: 'Up Sales เพิ่มยอดให้องค์กร',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: 16,
    coverage: '8',
  },
  {
    name: 'Complaint ร้องเรียนการให้บริการต่าง ๆ',
    requestTypes: ['Service', 'Internal Job'],
    priorities: ['Normal'],
    hours: null,
    coverage: '8',
  },
  {
    name: 'Internal: ขอดำเนินการ/เปลี่ยนแปลง แก้ไขอื่นๆ ภายใน OSD',
    requestTypes: ['Internal Job'],
    priorities: ['Normal'],
    hours: null,
    coverage: '8',
  },
  {
    name: 'IT Support: ร้องขอดำเนินการ/เปลี่ยนแปลง แก้ไข ที่เกี่ยวกับ IT ภายใน OSD',
    requestTypes: ['Internal Job'],
    priorities: ['Normal'],
    hours: null,
    coverage: '8',
  },
  {
    name: 'Bill Service : เก็บค่าบริการ',
    requestTypes: ['Internal Job'],
    priorities: ['Normal'],
    hours: null,
    coverage: '8',
  },
  {
    name: 'Partner-Preventive Maintenance: ตรวจสอบการบำรุงรักษาเชิงป้องกันของพันธมิตร',
    requestTypes: ['Service'],
    priorities: ['Normal'],
    hours: 24,
    coverage: '8',
  },
  {
    name: 'OSD-Preventive Maintenance: การบำรุงรักษาเชิงป้องกัน',
    requestTypes: ['Preventive Maintenance'],
    priorities: ['Normal'],
    hours: 24,
    coverage: '8',
  },
];

/** [หมวด, กลุ่ม (ว่าง = ไม่มีกลุ่ม), สินค้า/บริการ]. */
export const WORK_TYPES: readonly [string, string, string][] = [
  ['Voice Connectivity', 'Telephone', 'PSTN'],
  ['Voice Connectivity', 'Telephone', 'ISDN PRI (E1)'],
  ['Voice Connectivity', 'Telephone', 'SIP Trunk'],
  ['Voice Connectivity', 'Telephone', 'SIM Voice / SIM Data'],
  ['Voice Cloud', 'Telephone', 'SIP OSD'],
  ['Voice Cloud', 'Telephone', 'AWS'],
  ['Voice Cloud', 'Telephone', 'Nice Cxone'],
  ['Voice Cloud', 'Telephone', 'Avaya (CCaaS, Ucass)'],
  [
    'internet & Media',
    'Telephone',
    'ADSL / VDSL (Asymmetric Digital Subscriber Line)',
  ],
  ['internet & Media', 'Telephone', 'FTTx - Share'],
  ['internet & Media', 'Telephone', 'FTTx - Fixed-IP'],
  ['internet & Media', 'Telephone', 'Leased Line Internet'],
  ['internet & Media', 'Telephone', 'MPLS'],
  ['internet & Media', 'Telephone', 'MPLS IP VPN'],
  ['Software OSD', 'Telephone', 'D-Billing System'],
  ['Software OSD', 'Telephone', 'D-Contact (D-Call Center)'],
  [
    'Software OSD',
    'Telephone',
    'D-Block / Block / UnBlock / ตรวจสอบช่องทาง Block',
  ],
  ['Software OSD', 'Telephone', 'D-Call Attempt'],
  ['Software OSD', 'Telephone', 'D-Debt / D-Colllection'],
  ['Software OSD', 'Telephone', 'D-Broker'],
  ['Software OSD', 'Telephone', 'D-Recording System (Voice Recording)'],
  ['Software OSD', 'Telephone', 'D-PDPA CKCM_Cookie Consent Management'],
  ['Software OSD', 'Telephone', 'D-PDPA CSM_Consent Management'],
  ['Software OSD', 'Telephone', 'D-PDPA DSRM_Data Subject Right Management'],
  ['Software OSD', 'Telephone', 'D-Phone'],
  ['Software OSD', 'ATOM', 'AI Vision'],
  ['Software OSD', 'ATOM', 'Real-Time Dashboard'],
  ['Software OSD', 'ATOM', 'Smart Integration'],
  ['Software OSD', 'ATOM', 'Alert System'],
  ['Software OSD', 'ATOM', 'Custom Workflow'],
  ['Software OSD', 'ATOM', 'Deployment Options'],
  ['Software OSD', 'ATOM', 'Multilingual Search'],
  ['Software OSD', 'VOC', 'FeedbackEX'],
  ['Software OSD', 'VOC', 'EscalateEX'],
  ['Software OSD', 'VOC', 'EngageEX'],
  ['Software OSD', 'VOC', 'InsightEX'],
  ['Equipment', 'CCTV', 'CCTV Camera'],
  ['Equipment', 'CCTV', 'DVR / NVR'],
  ['Equipment', 'IP Phone', 'IP Phone'],
  ['Equipment', 'IP Phone', 'Wireless Phone'],
  ['Equipment', 'Equipment', 'Hardware'],
  ['Equipment', 'Equipment', 'Headset'],
  ['Equipment', 'Equipment', 'SBC'],
  ['Equipment', 'Equipment', 'ATA Cisco'],
  ['Equipment', 'Equipment', 'UPS'],
  ['Equipment', 'Equipment', 'Voice Gateway'],
  ['Equipment', 'Equipment', 'Wiring/ Cabling / LAN'],
  ['Equipment', 'Equipment', 'ตู้สาขาโทรศัพท์ (PABX)'],
  ['Equipment', 'Internal', 'Internal IT Support'],
  ['Equipment', 'Internal', 'Internal E-Mail ภายในองค์กร'],
  ['Equipment', 'Internal', 'Internal Notebook , PC'],
  ['Equipment', 'Internal', 'Internal Repair inside The OSD Building'],
  ['Equipment', 'Internal', 'Internal Daily Check list Monitor OSD'],
  ['Equipment', 'Internal', 'Internal Daily Check list Data Center OSD'],
  [
    'Security & Network',
    'Security & Network',
    'Core Network / Access Network / Access Point',
  ],
  ['Security & Network', 'Security & Network', 'Access Point (Wi-Fi)'],
  ['Security & Network', 'Security & Network', 'Firewall'],
  ['Security & Network', 'Security & Network', 'Antivirus'],
  ['Security & Network', 'Security & Network', 'Finger Scan / Key Card'],
  ['Security & Network', 'Security & Network', 'Router'],
  ['Security & Network', 'Security & Network', 'SD-WAN'],
  ['Security & Network', 'Security & Network', 'Server'],
  ['Security & Network', 'Security & Network', 'Switch'],
  ['Information', '', 'ชื่อ-สกุล ผู้ใช้บริการ'],
  ['Information', '', 'ผู้ติดต่อประสานงาน_Contact'],
  ['Information', '', 'เปลี่ยนที่อยู่'],
  ['Information', '', 'Outbound โทรออกหาลูกค้า'],
  ['Other (Specific if any)', '', 'Other (Specific if any)'],
  ['Other (Specific if any)', '', 'Whoscall'],
];

export interface SymptomSeed {
  name: string;
  /** `null` = ใช้ได้ทุก Request Type ที่ไม่ใช่ Incident. */
  requestType: string | null;
  /** เวลาต่างกันตามกลุ่มสินค้า: สินค้า และ [Priority, ชั่วโมง, การนับ]. */
  uses: { products: string[]; levels: [string, number, '24' | '8'][] }[];
}

export const SYMPTOMS: readonly SymptomSeed[] = [
  {
    name: 'Repair: แก้ไข ปัญหาโทรเข้าไม่ได้ , โทรออกไม่ได้ , เป็นทั้งโทรเข้า-ออก , การโทรออก เป็นสายไม่ว่าง , โทรออกไม่มีสัญญาณ',
    requestType: 'Incident',
    uses: [
      { products: ['PSTN'], levels: [['Critical', 24, '24']] },
      { products: ['SIP Trunk', 'SIP OSD'], levels: [['Critical', 4, '24']] },
    ],
  },
  {
    name: 'Repair: แก้ไข โทรเข้าได้โทรออกไม่ได้',
    requestType: 'Incident',
    uses: [
      {
        products: ['PSTN'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
      {
        products: ['ISDN PRI (E1)', 'SIP Trunk', 'SIP OSD', 'AWS'],
        levels: [
          ['Major', 6, '24'],
          ['Minor', 24, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: แก้ไข โทรออกได้โทรเข้าไม่ได้',
    requestType: 'Incident',
    uses: [
      {
        products: ['PSTN'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
      {
        products: ['ISDN PRI (E1)', 'SIP Trunk', 'SIP OSD', 'AWS'],
        levels: [
          ['Major', 6, '24'],
          ['Minor', 24, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: แก้ไข มีเสียงแทรกเสียงซ่าตอนสนทนา , ปัญหาคุณภาพเสียงไม่ดีคุยกันไม่รู้เรื่องเลย , พบปัญหาการสนทนาสัญญาณไม่เสถียร เสียงขาดๆหายๆ',
    requestType: 'Incident',
    uses: [
      {
        products: ['PSTN'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
      {
        products: ['ISDN PRI (E1)', 'SIP Trunk', 'SIP OSD', 'AWS'],
        levels: [
          ['Major', 6, '24'],
          ['Minor', 24, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: แก้ไข ยกหูไม่มีสัญญาณ,- ไม่มีสัญญาณ โทรเข้า – โทรออก , ยกหูสัญญาณเงียบ ไม่มีสัญญาณ',
    requestType: 'Incident',
    uses: [
      {
        products: ['PSTN'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
      {
        products: ['ISDN PRI (E1)', 'SIP Trunk', 'SIP OSD', 'AWS'],
        levels: [
          ['Major', 6, '24'],
          ['Minor', 24, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: แก้ไข โทรออกเลขหมายปลายทางไม่ได้บางเลขหมาย',
    requestType: 'Incident',
    uses: [
      {
        products: ['PSTN'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
      {
        products: ['ISDN PRI (E1)', 'SIP Trunk', 'SIP OSD', 'AWS'],
        levels: [
          ['Major', 6, '24'],
          ['Minor', 24, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: แก้ไข พบปัญหาการโทรออกไปปลายทาง แต่ไม่ได้ยินเสียงปลายทาง และสายตัด',
    requestType: 'Incident',
    uses: [
      {
        products: ['PSTN'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
      {
        products: ['ISDN PRI (E1)', 'SIP Trunk', 'SIP OSD', 'AWS'],
        levels: [
          ['Major', 6, '24'],
          ['Minor', 24, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: แก้ไข ปัญหาโทรเข้าไม่ได้ , โทรออกไม่ได้ , เป็นทั้งโทรเข้า-ออก , การโทรออก ISDN PRI เป็นสายไม่ว่าง , โทรออกไม่มีสัญญาณ',
    requestType: 'Incident',
    uses: [
      { products: ['ISDN PRI (E1)', 'AWS'], levels: [['Critical', 4, '24']] },
    ],
  },
  {
    name: 'ปัญหาคุณภาพสัญญาณ Voice เช่น สัญญาณขาด ๆ หาย ๆ / สายหลุดขณะสนทนา / ไม่มีสัญญาณในบริเวณดังกล่าว',
    requestType: 'Incident',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Minor', 48, '24']] },
    ],
  },
  {
    name: 'ปัญหาคุณภาพสัญญาณ Data เช่น อินเตอร์เน็ตช้า / ไม่มีสัญญาณในบริเวณดังกล่าว',
    requestType: 'Incident',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Minor', 48, '24']] },
    ],
  },
  {
    name: 'จดทะเบียนเลขหมาย SIM การ์ด ใหม่',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'Change Owner Transferจาก OSD ไป บุคคลธรรดา',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'Change Owner Transferจาก บุคคลธรรมดา ไป OSD',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'Change Owner Transferจาก บริษัท ไป OSD',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'Change Owner Transferจาก OSD ไป บริษัท',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'Transfer Dual Bill To Corporate เปลี่ยนจาก Dual Bill ไป Corporate',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'Switch Off ยกเลิกบริการ',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'เปลี่ยน SIM Replacement เลขหมายเดิม',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 8, '8']] },
    ],
  },
  {
    name: 'ขอระงับ SIM การ์ด หาย/เสีย',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 8, '8']] },
    ],
  },
  {
    name: 'สมัคร / ยกเลิก บริการเสริม',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 8, '8']] },
    ],
  },
  {
    name: 'สมัคร - ยกเลิก International Direct Dial',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 8, '8']] },
    ],
  },
  {
    name: 'สมัคร - ยกเลิก International Roaming และ Data Roaming Package',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 8, '8']] },
    ],
  },
  {
    name: 'รายละเอียดโปรโมชั่นที่ใช้บริการ',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 8, '8']] },
    ],
  },
  {
    name: 'ยอดค่าบริการระหว่างรอบบิล / ยอดค่าบริการที่ออกใบแจ้งค่าบริการแล้ว',
    requestType: 'Service',
    uses: [
      { products: ['SIM Voice / SIM Data'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'Repair: ไม่สามารถใช้งานอินเตอร์เน็ตได้',
    requestType: 'Incident',
    uses: [
      {
        products: [
          'ADSL / VDSL (Asymmetric Digital Subscriber Line)',
          'FTTx - Share',
          'FTTx - Fixed-IP',
        ],
        levels: [['Critical', 24, '24']],
      },
      {
        products: ['Leased Line Internet', 'MPLS'],
        levels: [['Critical', 4, '24']],
      },
    ],
  },
  {
    name: 'Repair: พบไฟสถานะที่ router ขึ้น LOS สีแดง , Link down',
    requestType: 'Incident',
    uses: [
      {
        products: [
          'ADSL / VDSL (Asymmetric Digital Subscriber Line)',
          'FTTx - Share',
          'FTTx - Fixed-IP',
        ],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหาไฟสีเขียวติดค้าง แต่ไม่สามารถใช้ Internet ได้',
    requestType: 'Incident',
    uses: [
      {
        products: [
          'ADSL / VDSL (Asymmetric Digital Subscriber Line)',
          'FTTx - Share',
          'FTTx - Fixed-IP',
        ],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: ไม่สามารถรับ-ส่ง Mail ได้ แต่ออกเน็ตได้ปกติ',
    requestType: 'Incident',
    uses: [
      {
        products: [
          'ADSL / VDSL (Asymmetric Digital Subscriber Line)',
          'FTTx - Share',
          'FTTx - Fixed-IP',
        ],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
      {
        products: ['Leased Line Internet', 'MPLS', 'MPLS IP VPN'],
        levels: [
          ['Major', 6, '24'],
          ['Minor', 24, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: พบ Link down',
    requestType: 'Incident',
    uses: [
      {
        products: ['Leased Line Internet', 'MPLS'],
        levels: [
          ['Major', 6, '24'],
          ['Minor', 24, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: ไม่สามารถใช้งานอินเตอร์เน็ตได้ พบ Link down',
    requestType: 'Incident',
    uses: [{ products: ['MPLS IP VPN'], levels: [['Critical', 4, '24']] }],
  },
  {
    name: 'Repair: ไม่สามารถใช้งาน D-Billing',
    requestType: 'Incident',
    uses: [
      { products: ['D-Billing System'], levels: [['Critical', 24, '24']] },
    ],
  },
  {
    name: 'Repair: พบปัญหาไม่สามารถดึง Report ได้ หรือ Report Error',
    requestType: 'Incident',
    uses: [
      {
        products: ['D-Billing System'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: ไม่สามารถใช้งานโทรเข้า - โทรออกได้',
    requestType: 'Incident',
    uses: [
      {
        products: ['D-Contact (D-Call Center)'],
        levels: [['Critical', 24, '24']],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหาเสียงขาดๆ หาย และสายตัด',
    requestType: 'Incident',
    uses: [
      {
        products: ['D-Contact (D-Call Center)'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: ไม่พบ agent.xxxx ใน group.xxxx ที่หน้า dcallcenter',
    requestType: 'Incident',
    uses: [
      {
        products: ['D-Contact (D-Call Center)'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหาเบอร์ไม่วนเข้า agent อื่นใน group',
    requestType: 'Incident',
    uses: [
      {
        products: ['D-Contact (D-Call Center)'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: ไม่พบไฟล์เสียงที่หน้า dcallcenter',
    requestType: 'Incident',
    uses: [
      {
        products: ['D-Contact (D-Call Center)'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหาระบบ ไม่บล๊อก ตามเงื่อนไข',
    requestType: 'Incident',
    uses: [
      {
        products: ['D-Block / Block / UnBlock / ตรวจสอบช่องทาง Block'],
        levels: [['Critical', 24, '24']],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหาไม่สามารถ Chang password ได้',
    requestType: 'Incident',
    uses: [
      {
        products: [
          'D-Block / Block / UnBlock / ตรวจสอบช่องทาง Block',
          'D-Debt / D-Colllection',
          'D-Broker',
        ],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหาไม่สามารถโทรออกได้',
    requestType: 'Incident',
    uses: [{ products: ['D-Call Attempt'], levels: [['Critical', 24, '24']] }],
  },
  {
    name: 'Repair: พบปัญหาเบอร์ในไว้ white list ไม่สามารถโทรออกได้',
    requestType: 'Incident',
    uses: [
      {
        products: ['D-Call Attempt'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหาการโทรออกเกิน ที่กำหนดไว้',
    requestType: 'Incident',
    uses: [
      {
        products: ['D-Call Attempt'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหาเข้าหน้าระบบ D-Debt ไม่ได้',
    requestType: 'Incident',
    uses: [
      {
        products: ['D-Debt / D-Colllection'],
        levels: [['Critical', 24, '24']],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหาข้อมูลในระบบไม่ถูกต้อง',
    requestType: 'Incident',
    uses: [
      {
        products: ['D-Debt / D-Colllection', 'D-Broker'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหาเข้าหน้าระบบ D-broker ไม่ได้',
    requestType: 'Incident',
    uses: [{ products: ['D-Broker'], levels: [['Critical', 24, '24']] }],
  },
  {
    name: 'Repair: พบปัญหาภาพไม่ขึ้นที่ตัวเครื่องบันทึก , พบปัญหาไม่สามารถดูภาพ CCTV ได้',
    requestType: 'Incident',
    uses: [{ products: ['CCTV Camera'], levels: [['Critical', 24, '24']] }],
  },
  {
    name: 'Repair: พบปัญหาเครื่องไม่บันทึกภาพ ,พบปัญหาไม่สามารถดูภาพ CCTV ได้',
    requestType: 'Incident',
    uses: [
      {
        products: ['CCTV Camera', 'DVR / NVR'],
        levels: [['Critical', 24, '24']],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหาดูกล้องผ่าน Software และ มือถือไม่ได้',
    requestType: 'Incident',
    uses: [
      {
        products: ['CCTV Camera'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหากล้องเสียภาพไม่ขึ้น',
    requestType: 'Incident',
    uses: [
      {
        products: ['CCTV Camera'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'Repair: พบปัญหากล้องหรืออุปกรณ์อื่น ชำรุด',
    requestType: 'Incident',
    uses: [
      {
        products: ['CCTV Camera'],
        levels: [
          ['Major', 48, '24'],
          ['Minor', 72, '24'],
        ],
      },
    ],
  },
  {
    name: 'เพิ่ม-เปลี่ยนแปลง ชื่อ-สกุล ผู้ใช้บริการ',
    requestType: null,
    uses: [
      { products: ['ชื่อ-สกุล ผู้ใช้บริการ'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'เพิ่ม-ลบ-เปลี่ยนแปลง Contact',
    requestType: null,
    uses: [
      {
        products: ['ผู้ติดต่อประสานงาน_Contact'],
        levels: [['Normal', 24, '8']],
      },
    ],
  },
  {
    name: 'เพิ่ม-เปลี่ยนแปลงที่อยู่ ใบแจ้งค่าบริการ / ใบกำกับภาษี',
    requestType: null,
    uses: [{ products: ['เปลี่ยนที่อยู่'], levels: [['Normal', 24, '8']] }],
  },
  {
    name: 'Welcome แนะนำบริการให้ลูกค้า',
    requestType: null,
    uses: [
      { products: ['Outbound โทรออกหาลูกค้า'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'Outbound โทรออกหาลูกค้าประจำเดือน',
    requestType: null,
    uses: [
      { products: ['Outbound โทรออกหาลูกค้า'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'Customer Relationship การสร้างความสัมพันธ์กับลูกค้า',
    requestType: null,
    uses: [
      { products: ['Outbound โทรออกหาลูกค้า'], levels: [['Normal', 24, '8']] },
    ],
  },
  {
    name: 'เพิ่ม-เปลี่ยนแปลง ชื่อ-สกุล บน App Whoscall',
    requestType: null,
    uses: [{ products: ['Whoscall'], levels: [['Normal', 480, '8']] }],
  },
  {
    name: 'Unlock Whoscall',
    requestType: null,
    uses: [{ products: ['Whoscall'], levels: [['Normal', 480, '8']] }],
  },
];
