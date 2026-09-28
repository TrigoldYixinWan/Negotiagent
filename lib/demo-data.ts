import type { DocumentItem, RagSource } from './document-types';

const now = Date.now();

export const demoDocuments: DocumentItem[] = [
  {
    id: 'demo-tribal-leaders',
    name: '25_First_Meeting_with_Tribal_Leaders.pdf',
    fileType: 'PDF',
    mimeType: 'application/pdf',
    sizeBytes: 31744,
    enabled: true,
    chunkCount: 4,
    status: 'ready',
    visibility: 'only_me',
    createdAt: now - 42 * 60 * 1000,
    updatedAt: now - 42 * 60 * 1000,
    category: 'Primary stakeholder',
    preview:
      'The tribal council links access to the detained staff with three expectations: restart hospital activity, address guard-family compensation, and reinforce the local measles response.',
    extractedText: `FIRST MEETING WITH TRIBAL LEADERS\n\nThe Beta Town tribal council expects all discussions to take place at the council office and warns against unsanctioned contact with the detained international staff.\n\nThe council requests three visible commitments from HfA: prompt restoration of hospital activity, a response to compensation claims from the families of local guards killed while protecting the hospital, and reinforcement of local capacity to respond to the measles outbreak.\n\nThe council indicates that access to the nine staff members and the resumption of hospital operations depend on credible movement on these issues.`,
    isDemo: true,
  },
  {
    id: 'demo-head-surgeon',
    name: '21_Meeting_with_HfA_Head_Surgeon.pdf',
    fileType: 'PDF',
    mimeType: 'application/pdf',
    sizeBytes: 33792,
    enabled: true,
    chunkCount: 4,
    status: 'ready',
    visibility: 'only_me',
    createdAt: now - 64 * 60 * 1000,
    updatedAt: now - 64 * 60 * 1000,
    category: 'Detained staff',
    preview:
      'Nine Swiss staff remain confined with basic needs met but communications cut. The head surgeon urges a middle ground while HfA maintains a strict no-ransom policy.',
    extractedText: `MEETING WITH THE HFA HEAD SURGEON\n\nThe nine Swiss surgical staff have food, water, and electricity, but their communications are cut and armed guards restrict movement. One team member may leave each day for necessities.\n\nThe head surgeon reports a serious breach of trust caused by HfA's abrupt transition planning. Some staff seek immediate repatriation; others would continue limited work.\n\nHfA states that a long-term presence is no longer viable and that it follows a strict no-ransom policy. The head surgeon urges a negotiated middle ground before the labor dispute becomes an unambiguous hostage crisis.`,
    isDemo: true,
  },
  {
    id: 'demo-swiss',
    name: '15_Minutes_Swiss_Ambassador.pdf',
    fileType: 'PDF',
    mimeType: 'application/pdf',
    sizeBytes: 41164,
    enabled: true,
    chunkCount: 5,
    status: 'ready',
    visibility: 'only_me',
    createdAt: now - 2 * 60 * 60 * 1000,
    updatedAt: now - 2 * 60 * 60 * 1000,
    category: 'Donor position',
    preview:
      'The Swiss ambassador rejects ransom but may seek special funds for minimum services and the measles response, while recommending repatriation and alternative surgeons.',
    extractedText: `MINUTES - SWISS AMBASSADOR\n\nThe ambassador supports HfA's redeployment to Gamma and cautions against ransom payments. He recommends collaboration with the UN coordinator and offers federal negotiation expertise, which HfA declines while the incident is treated as a labor dispute.\n\nHe is willing to ask Bern for special funds to sustain minimum health services, including a response to the measles outbreak, as part of a compromise that facilitates staff release. He recommends repatriating the Swiss team and sourcing alternative surgeons for any transitional activity.`,
    isDemo: true,
  },
  {
    id: 'demo-patients',
    name: '20_Meeting_with_Patient_Association_Representatives.pdf',
    fileType: 'PDF',
    mimeType: 'application/pdf',
    sizeBytes: 42803,
    enabled: true,
    chunkCount: 4,
    status: 'ready',
    visibility: 'only_me',
    createdAt: now - 3 * 60 * 60 * 1000,
    updatedAt: now - 3 * 60 * 60 * 1000,
    category: 'Community needs',
    preview:
      'The patient association reports urgent surgical cases, children needing reconstructive care, a growing measles outbreak, and unaffordable referrals to the capital.',
    extractedText: `MEETING WITH PATIENT ASSOCIATION REPRESENTATIVES\n\nThe association presents urgent surgical cases, including road-accident patients without care. It also documents children living with scars and deformities after inadequate treatment.\n\nA growing measles outbreak is alarming local families. Residents cannot afford referral care in the capital and fear that unmet needs will increase pressure through tribal networks.\n\nThe association asks HfA to restore services and supports dialogue that returns the detained staff to the hospital.`,
    isDemo: true,
  },
  {
    id: 'demo-guards',
    name: '23_Meeting_with_Local_Guards_and_Families.pdf',
    fileType: 'PDF',
    mimeType: 'application/pdf',
    sizeBytes: 44339,
    enabled: true,
    chunkCount: 4,
    status: 'ready',
    visibility: 'only_me',
    createdAt: now - 4 * 60 * 60 * 1000,
    updatedAt: now - 4 * 60 * 60 * 1000,
    category: 'Security claims',
    preview:
      'Guard representatives seek recognition and support for widows. They blame the abrupt departure and defer any staff-release decision to the tribal leaders.',
    extractedText: `MEETING WITH LOCAL GUARDS AND FAMILIES\n\nWidows of guards killed while protecting the hospital ask how their families will survive after HfA's departure. Representatives frame their claim as recognition of the guards' contribution to safe operations.\n\nHfA acknowledges that the abrupt departure and lack of consultation were mistakes and commits to take the compensation question to headquarters. Guard representatives defer the staff-release decision to the tribal leaders.`,
    isDemo: true,
  },
  {
    id: 'demo-tribespeople',
    name: '24_Meeting_with_Tribespeople.pdf',
    fileType: 'PDF',
    mimeType: 'application/pdf',
    sizeBytes: 33587,
    enabled: true,
    chunkCount: 3,
    status: 'ready',
    visibility: 'only_me',
    createdAt: now - 5 * 60 * 60 * 1000,
    updatedAt: now - 5 * 60 * 60 * 1000,
    category: 'Security incident',
    preview:
      'An unscheduled attempt to reach the residence escalated when armed tribespeople loaded their weapons. The delegation withdrew to avoid further danger.',
    extractedText: `MEETING WITH TRIBESPEOPLE\n\nThe HfA delegation attempted an unscheduled visit to the staff residence before meeting the tribal council. Armed individuals stopped the vehicle and the local commander said he had no authorization for the visit.\n\nWhen the delegation pressed for a brief meeting with the head surgeon, the group became agitated and loaded firearms. The delegation withdrew. Future contact should use agreed channels and the tribal council venue.`,
    isDemo: true,
  },
];

export const demoSources: RagSource[] = [
  {
    documentId: 'demo-head-surgeon',
    documentName: '21_Meeting_with_HfA_Head_Surgeon.pdf',
    position: 2,
    content:
      "HfA follows a strict no-ransom policy. The head surgeon urges a negotiated middle ground before the labor dispute becomes an unambiguous hostage crisis.",
    visibility: 'only_me',
    score: 9.6,
  },
  {
    documentId: 'demo-tribal-leaders',
    documentName: '25_First_Meeting_with_Tribal_Leaders.pdf',
    position: 1,
    content:
      'The council requests restored hospital activity, a response to guard-family compensation claims, and reinforced local capacity for the measles outbreak.',
    visibility: 'only_me',
    score: 9.3,
  },
  {
    documentId: 'demo-swiss',
    documentName: '15_Minutes_Swiss_Ambassador.pdf',
    position: 3,
    content:
      'The ambassador may seek special funds for minimum health services and the measles response, while recommending repatriation and alternative surgeons.',
    visibility: 'only_me',
    score: 9.0,
  },
  {
    documentId: 'demo-guards',
    documentName: '23_Meeting_with_Local_Guards_and_Families.pdf',
    position: 1,
    content:
      "Widows seek support and recognition for guards killed protecting the hospital. Representatives defer the staff-release decision to tribal leaders.",
    visibility: 'only_me',
    score: 8.7,
  },
];

export const demoQuestion =
  'What package could secure the staff release without breaching the no-ransom policy?';

export const demoAnswer = `A defensible package would separate humanitarian commitments from the release decision:\n\n1. Offer a short, time-bound restart of essential services and a measles response, funded as patient care rather than payment for release.\n2. Commit to a monitored handover plan using alternative clinicians, while repatriating the nine Swiss staff after release.\n3. Open a separate, transparent review of guard-family claims; do not make compensation conditional on release.\n4. Sequence implementation around verified staff access and safe release, using the tribal council venue and a neutral third party.\n\nThis preserves HfA's no-ransom principle while addressing the community's stated interests and the immediate public-health risk.`;
