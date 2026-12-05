import type { LTWorkerConfig } from '../types/startup';

import * as reviewContentWorkflow from './workflows/review-content';
import * as kitchenSinkWorkflow from './workflows/kitchen-sink';
import * as basicEchoWorkflow from './workflows/basic-echo';
import * as assemblyLineWorkflow from './workflows/assembly-line';
import * as workstationWorkflow from './workflows/assembly-line/worker';
import * as stepIteratorWorkflow from './workflows/assembly-line/iterator';
import * as reverterWorkflow from './workflows/assembly-line/reverter';
import * as basicSignalWorkflow from './workflows/basic-signal';
import * as efficientSignalWorkflow from './workflows/efficient-signal';
import * as batchSignalWorkflow from './workflows/batch-signal';
import * as batchFanoutWorkflow from './workflows/batch-fanout';
import * as rollupBinWorkflow from './workflows/rollup-bin';
import { ROLLUP_BIN_ROLE, ROLLUP_MEMBER_ROLE } from './workflows/rollup-bin';
import * as consolidationWorkflow from './workflows/consolidation';
import { CONSOLIDATION_ROLES, SERVICE_LEVELS } from './workflows/consolidation';
import * as richFormWorkflow from './workflows/rich-form';
import * as acmeStationsWorkflow from './workflows/acme-stations';
import { ACME_ADDONS_ROLE } from './workflows/acme-stations/forms';
import * as relatedEscalationsWorkflow from './workflows/related-escalations';
import { REL_ORIGINATOR_ROLE } from './workflows/related-escalations/forms';
import * as transitionChainWorkflow from './workflows/transition-chain';
import { TXN_STEP1_ROLE, TXN_STEP2_ROLE, TXN_STEP3_ROLE } from './workflows/transition-chain/forms';
import * as checklistConfirmationWorkflow from './workflows/checklist-confirmation';
import * as relabelWorkflow from './workflows/relabel';
import * as documentIntakeWorkflow from './workflows/document-intake';
import { INTAKE_ROLE } from './workflows/document-intake/forms';
import * as prescriptionReviewWorkflow from './workflows/prescription-review';
import { PRESCRIPTION_ROLE } from './workflows/prescription-review/forms';
import * as constraintFormWorkflow from './workflows/constraint-form';
import * as parameterizedFormWorkflow from './workflows/parameterized-form';
import { VERDICT_ROLE } from './workflows/parameterized-form/forms';
import * as lookupCascadeWorkflow from './workflows/lookup-cascade';
import { CASCADE_ROLE } from './workflows/lookup-cascade/forms';
import * as policyDocumentWorkflow from './workflows/policy-document';
import * as printRoutingWorkflow from './workflows/print-routing';
import * as orthoPipelineWorkflow from './workflows/ortho-pipeline';
import * as printerTwinWorkflow from './workflows/printer-twin';
import * as fleetToolsWorkflow from './workflows/fleet-tools';
import * as machineLineWorkflow from './workflows/machine-line';
import { LINE_ROLE } from '../services/machines/contracts';
import { FLEET_TOOLS_INPUT_SCHEMA, FLEET_TOOLS_ENVELOPE_METADATA, FLEET_SERIALS_LOOKUP, FLEET_MATERIALS_LOOKUP } from './workflows/fleet-tools/forms';
import { WORKFLOW_ICONS } from '../types/workflow-icons';
import {
  PRINT_FARM_DIABETIC,
  PRINT_FARM_STANDARD,
  PRINTER_POOL_DIABETIC,
  PRINTER_POOL_STANDARD,
  PRINT_FARMER_DIABETIC,
  PRINT_FARMER_STANDARD,
} from './workflows/print-routing/types';
import {
  PRINT_ONBOARDER,
  PRINT_SERVICER,
  PRINTER_FLEET,
  PRINT_JOBS,
} from './workflows/printer-twin/types';

// ── Role constants ──────────────────────────────────────────────────────────

const REVIEWER = 'reviewer';
const ENGINEER = 'engineer';
const ADMIN = 'admin';
const SUPERADMIN = 'superadmin';
const GRINDER = 'grinder';
const GLUER = 'gluer';
const INTAKE_REVIEWER = 'intake-reviewer';
const CHECKLIST_OPERATOR = 'checklist-operator';
const QUALITY_REVIEWER = 'quality-reviewer';
const POLICY_DOCUMENT = 'policy-document';

const CERTIFIED_ROLES = [REVIEWER, ENGINEER, ADMIN];
const INVOCATION_ROLES = [SUPERADMIN, ENGINEER];

// ── Workflow configs ────────────────────────────────────────────────────────

const reviewContentConfig: LTWorkerConfig = {
  description: 'Content review — AI-powered moderation with human escalation for low-confidence results',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: REVIEWER,
  roles: CERTIFIED_ROLES,
  toolTags: ['document-processing', 'vision', 'ocr', 'translation'],
  envelopeSchema: {
    data: { contentId: 'article-001', content: 'Content to review...', contentType: 'article' },
    metadata: { source: 'dashboard' },
  },
  resolverSchema: {
    approved: true,
    analysis: { confidence: 0.95, flags: [], summary: 'Manually reviewed and approved.' },
  },
};

const kitchenSinkConfig: LTWorkerConfig = {
  description: 'Kitchen sink — demonstrates sleep, signals, parallel activities, escalation, and every durable primitive',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: REVIEWER,
  roles: CERTIFIED_ROLES,
  envelopeSchema: {
    data: { name: 'World', mode: 'full' },
    metadata: { source: 'dashboard' },
  },
};

const basicEchoConfig: LTWorkerConfig = {
  description: 'Basic echo — sleeps, then echoes input with identity context. Minimal durable workflow.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  envelopeSchema: {
    data: { message: 'Hello, Long Tail!', sleepSeconds: 1 },
    metadata: { source: 'dashboard' },
  },
};

const basicSignalConfig: LTWorkerConfig = {
  description: 'Signal-based escalation — workflow stays running while waiting for human input via conditional',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: REVIEWER,
  envelopeSchema: {
    data: { message: 'Deployment approval needed for v2.1.0', role: REVIEWER },
    metadata: { source: 'dashboard' },
  },
  resolverSchema: {
    properties: {
      approved: { type: 'boolean', default: false, description: 'Approve this deployment?' },
      notes: { type: 'string', default: '', description: 'Reviewer notes — visible to the workflow author' },
    },
  },
};

const efficientSignalConfig: LTWorkerConfig = {
  description: 'Signal-based escalation (efficient) — same human-in-the-loop as basicSignal, but the escalation row is written atomically in the workflow\'s Leg1 via condition(config): no separate create activity, no enrich. Invoke both and compare.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: REVIEWER,
  envelopeSchema: {
    data: { message: 'Deployment approval needed for v2.1.0 (efficient path)', role: REVIEWER },
    metadata: { source: 'dashboard' },
  },
  resolverSchema: {
    properties: {
      approved: { type: 'boolean', default: false, description: 'Approve this deployment?' },
      notes: { type: 'string', default: '', description: 'Reviewer notes — visible to the workflow author' },
    },
  },
};

const batchSignalConfig: LTWorkerConfig = {
  description: 'Batch accumulator escalation — ONE escalation declares N item keys (batch: [...]); each contributor submits their item via resolve-batch-item, and only the LAST submission resolves the row and resumes the workflow with the full collection. Interim fills are cheap row updates; the workflow never wakes per item.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: REVIEWER,
  envelopeSchema: {
    data: { message: 'Submit each station result for the order', role: REVIEWER, orderId: 'order-123' },
    metadata: { source: 'dashboard' },
  },
  resolverSchema: {
    properties: {
      ok: { type: 'boolean', default: false, description: 'Did this station complete its item?' },
      notes: { type: 'string', default: '', description: 'Station notes — visible to the workflow author' },
    },
  },
};

const rollupBinConfig: LTWorkerConfig = {
  description: 'Open accumulator — ONE container escalation fills over time (accumulate: { max }); each bag joins it via POST /:id/accumulate, a by-signal-key or by-metadata add, or a scan rule with the accumulate verb. The bin resolves at max, on its SLA timer, or by hand, and on every path the workflow receives the ordered collection plus the trigger that ended the wait.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: ROLLUP_BIN_ROLE,
  envelopeSchema: {
    data: { binKey: 'bin-7', max: 4, timeout: '2h', role: ROLLUP_BIN_ROLE, message: 'Scan each bag into the bin' },
    metadata: { source: 'dashboard' },
  },
  resolverSchema: {
    properties: {
      shippedBy: { type: 'string', default: '', description: 'Carrier or hand-off note when the bin is closed by hand' },
    },
  },
};

const rollupMemberConfig: LTWorkerConfig = {
  description: 'The reciprocal side of the rollup bin — a bag\'s own accumulator of one. Adding the bag to a bin with a reciprocal writes both rows in ONE statement; the bag resolves the moment it is placed.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: ROLLUP_MEMBER_ROLE,
  envelopeSchema: {
    data: { orderId: 'order-123', binKey: 'bin-7', role: ROLLUP_MEMBER_ROLE },
    metadata: { source: 'dashboard' },
  },
};

const consolidationOrderConfig: LTWorkerConfig = {
  description: 'One order through two stations (prep, check), each a wait carrying the order\'s destination and service level, then staged until it is placed in its destination\'s container with a reciprocal add.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: CONSOLIDATION_ROLES.PREP,
  envelopeSchema: {
    data: { orderId: 'order-101', destination: 'north', serviceLevel: SERVICE_LEVELS.STANDARD },
    metadata: { source: 'dashboard' },
  },
};

const consolidationBinConfig: LTWorkerConfig = {
  description: 'A container per destination: an open accumulator whose list shows what it holds, split by service level, and what is still coming toward it from the stations.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: CONSOLIDATION_ROLES.BIN,
  envelopeSchema: {
    data: { binKey: 'A-3', destination: 'north', max: 12, timeout: '8h' },
    metadata: { source: 'dashboard' },
  },
};

const batchFanoutConfig: LTWorkerConfig = {
  description: 'Batch fanout — a parent spawns three children with startChild (fire-and-forget) and parks ONE batch accumulator. Each child parks its own escalation; resolving a child calls home and fills that child\'s batch item. The LAST fill resolves the accumulator and resumes the parent with the full collection — one wait for the whole fan-out, no executeChild coupling.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: REVIEWER,
  envelopeSchema: {
    data: { orderId: 'order-123', role: REVIEWER, message: 'Resolve all three child items; the parent resumes on the last one' },
    metadata: { source: 'dashboard' },
  },
};

const batchFanoutChildConfig: LTWorkerConfig = {
  description: 'Batch fanout child — parks one escalation; on resolution, calls home to the parent accumulator via resolve-batch-item (as the resolving person, with retry until the parent has parked).',
  invocable: false,
  defaultRole: REVIEWER,
  resolverSchema: {
    properties: {
      ok: { type: 'boolean', default: false, description: 'Did this item complete successfully?' },
      notes: { type: 'string', default: '', description: 'Notes — delivered to the parent inside the collection' },
    },
  },
};

const checklistConfirmationConfig: LTWorkerConfig = {
  description: 'Checklist confirmation — runtime-driven dynamic checkboxes. Supply count (1–20, default 3); the workflow generates that many labelled steps in the escalation envelope and suspends. The dashboard renders them via the checklist widget. Reference example for x-lt-widget: checklist + x-lt-source.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: CHECKLIST_OPERATOR,
  envelopeSchema: {
    data: { count: 5 },
    metadata: { source: 'dashboard' },
  },
};

const relabelConfig: LTWorkerConfig = {
  description: 'Relabel — reprint a label when its text changes. Parks one escalation on relabeler asking for the label\'s second line, then prints the named template for the target with that line as {item.subtitle}, through the storage-drop label transport (labels/<jobId>.zpl in file storage). The print is recorded in the label ledger and keyed by the workflow id so a replay never prints twice.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: relabelWorkflow.RELABELER_ROLE,
  envelopeSchema: {
    data: { template: 'bin-label', target: 'A-3' },
  },
};

const documentIntakeConfig: LTWorkerConfig = {
  description: 'Document intake — reference example for verifying model-extracted values beside the documents they came from. Stores a sample application (PDF) and ID card (image), proposes values with a confidence score each, and parks one review on intake-verifier: the documents sit in a pane beside the fields (x-lt-layout split, the document widget over signed file links), fields under 85% carry a tranche rule (x-lt-confidence), and every edit shows what the value was. The workflow records each correction.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: INTAKE_ROLE,
  envelopeSchema: {
    data: { applicationId: 'APP-1043' },
    metadata: { source: 'dashboard' },
  },
};

const prescriptionReviewConfig: LTWorkerConfig = {
  description: 'Prescription review — reference example for paired values beside a document. Stores a sample signed prescription (PDF), proposes each eye\'s values with a confidence score, and parks one review on prescription-verifier: the prescription sits in the split pane, and the eight eye fields share x-lt-column-group "eyes", so each measure reads left | right on one row in the field half and stacks when it is narrow.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: PRESCRIPTION_ROLE,
  envelopeSchema: {
    data: { orderId: 'RX-2043' },
    metadata: { source: 'dashboard' },
  },
};

const parameterizedFormConfig: LTWorkerConfig = {
  description: 'Parameterized form — reference example for per-row form parameterization: one static role form whose quantity dropdowns (x-lt-options from envelope.left/right_quantity_options) and Return To station list (envelope.return_stations) carry different legal values per escalation, guarded by x-lt-require-sum (both quantities default to 0; their sum must reach 1). Invoke with different counts and stations to see the same form offer different options per row.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: VERDICT_ROLE,
  envelopeSchema: {
    data: {
      left_count: 3,
      right_count: 2,
      return_stations: ['molding', 'finishing'],
    },
    metadata: { source: 'dashboard' },
  },
};

const lookupCascadeConfig: LTWorkerConfig = {
  description: 'Lookup cascade — reference example for versioned knowledge lookups: one static role form whose dropdowns read versioned knowledge editions (x-lt-options from the lookup domain), a cascading country → region pair (lookup.geo.regions.{{resolver.country}} — region stays disabled until a country is chosen), and a lookup-sourced checklist. Invoke with materials_version 1 vs 2 to see two rows offer different material sets from the same form, or current to follow the newest edition.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: CASCADE_ROLE,
  envelopeSchema: {
    data: { materials_version: 2 },
    metadata: { source: 'dashboard' },
  },
};

const constraintFormConfig: LTWorkerConfig = {
  description: 'Constraint form — reference example for every pre-submission guard: dynamic min/max (score floor from envelope.min_score, notes cap from envelope.max_notes_length), pattern (reference code), hidden required field (rejection_reason visible only when unapproved), and checklist widget with per-item required flags. Invoke with different min_score values to see dynamic bounds in action.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: QUALITY_REVIEWER,
  envelopeSchema: {
    data: {
      min_score: 60,
      max_notes_length: 500,
      checklist_items: [
        { id: 'documentation', label: 'All supporting documentation is attached', required: true },
        { id: 'contact_verified', label: 'Contact details have been verified', required: true },
        { id: 'photos', label: 'Before/after photos are present', required: false },
      ],
    },
    metadata: { source: 'dashboard' },
  },
};

const richFormConfig: LTWorkerConfig = {
  description: 'Rich form showcase — exercises every HITL form feature: dates, email, file upload, two-column layout, required fields, read-only, ordering. Reference example for the role-owned, versioned escalation interface (form_schema + resolver_schema, x-lt-bind).',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: INTAKE_REVIEWER,
  envelopeSchema: {
    data: { role: INTAKE_REVIEWER },
    metadata: { source: 'dashboard' },
  },
};

const relPlateConfig: LTWorkerConfig = {
  description: 'Plate — child workflow for a single plate in a claimed walk. Parks one rel-plate row faceted with the walk\'s originId, waits for the inline Bagged ✓ (or full-form) resolve, and signals the parent orchestrator.',
  invocable: false,
  defaultRole: 'rel-plate',
};

const relatedEscalationsConfig: LTWorkerConfig = {
  description: 'Related Escalations — the reference workflow for x-lt-embed widgets and the ownership-scope query contract. A two-stage review chain (rel-originator escalates to rel-reviewer, whose form embeds a deep-link, the originating escalation card, and a sibling-item list) followed by a claimed walk: rel-walker claims the walk (identity via $resolution), plates bulk-assign atomically, and the rel-closer form embeds the walker\'s own plates (assigned: "me") with inline Bagged ✓ actions and a submit-guard that unlocks when the walk drains.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: REL_ORIGINATOR_ROLE,
  envelopeSchema: {
    data: {
      orderId: 'ORD-0001',
      customerId: 'CUST-0001',
      amount: '249.99',
    },
    metadata: { source: 'dashboard' },
  },
};

const transitionChainConfig: LTWorkerConfig = {
  description: [
    '### Transition Chain',
    '',
    'A three-step onboarding **wizard** that feels like one multi-page form — submit a step',
    'and you are carried straight to the next, with no queue to hunt through.',
    '',
    '**How it flows**',
    '',
    '- **Step 1 · Account** — open to the pool; whoever claims and submits it becomes the *owner*.',
    '- **Step 2 · Preferences** — _born assigned_ to the owner and opened automatically.',
    '- **Step 3 · Confirm** — the final step; submitting lands you on the onboarding queue.',
    '',
    '**What it demonstrates**',
    '',
    '- `condition({ assignee, durationMinutes, parentId })` — the follow-on is created **already',
    '  assigned** in one atomic commit (HotMesh 0.27.0), with no create-then-claim race.',
    '- `x-lt-transition` — the friendly wait screen bridging one step to the next.',
    '- `x-lt-transition-done` — the client-side "where next" for the terminal step.',
    '',
    'Invoke with an `account` name and walk the chain end to end.',
  ].join('\n'),
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: TXN_STEP1_ROLE,
  roles: [TXN_STEP1_ROLE, TXN_STEP2_ROLE, TXN_STEP3_ROLE],
  // Registered, never certified — configs with roles derive certified=true otherwise.
  certified: false,
  envelopeSchema: {
    data: { account: 'Acme Corp' },
    metadata: { source: 'dashboard' },
  },
};

const acmeWidgetConfig: LTWorkerConfig = {
  description: 'Acme widget — the reference two-station fabrication flow behind the perfect-form pair: a dictionary of widget facts, one explicit Choose… decision, linear conditional reveals, pre-checked standard checks beside clickable custom work, and the rejection report. The acme-addons and acme-final-qa roles own the versioned forms.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: ACME_ADDONS_ROLE,
  envelopeSchema: {
    data: {
      po: 'ACME-1042',
      widgetId: 'wgt-8127',
      leftQuantity: 1,
      rightQuantity: 1,
      widgetType: 'Standard',
      sizeCode: 'S2',
      material: 'alloy',
      certified: false,
      addons: [
        { id: 'mount_front', label: 'Mount — front, left — verified on the widget' },
        { id: 'gasket_std', label: 'Gasket — standard — verified on the widget' },
      ],
    },
    metadata: { source: 'dashboard' },
  },
};

const policyDocumentConfig: LTWorkerConfig = {
  description: 'Policy document — a looped workflow that keeps ONE live policy escalation at a time; members revise it and each resolved revision is the audit trail. Reference example for the role-owned, versioned LIST view (list_schema).',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: POLICY_DOCUMENT,
  envelopeSchema: {
    data: { role: POLICY_DOCUMENT, title: 'Refund Policy', owner: 'Legal' },
    metadata: { source: 'dashboard' },
  },
};

const assemblyLineConfig: LTWorkerConfig = {
  description: 'Assembly line — orchestrates sequential stations with parallel child workflows and human escalation at each step',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: REVIEWER,
  roles: CERTIFIED_ROLES,
  envelopeSchema: {
    data: {
      productName: 'Widget A',
      stations: [
        { stationName: GRINDER, role: GRINDER, instructions: 'Grind widget to spec.' },
        { stationName: GLUER, role: GLUER, instructions: 'Bond components. Verify bond strength.' },
      ],
    },
    metadata: { source: 'dashboard' },
  },
};

const stepIteratorConfig: LTWorkerConfig = {
  description: 'Step iterator — walks a list of stations sequentially, spawning a child workstation for each step',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: REVIEWER,
  roles: CERTIFIED_ROLES,
  envelopeSchema: {
    data: {
      name: 'Widget B',
      steps: [
        { stationName: GRINDER, role: GRINDER, instructions: 'Grind widget to spec.' },
        { stationName: GLUER, role: GLUER, instructions: 'Bond components. Verify bond strength.' },
      ],
    },
    metadata: { source: 'dashboard' },
  },
};

const reverterConfig: LTWorkerConfig = {
  description: 'Reverter — like stepIterator but supports revert-on-rejection, stepping backwards through the assembly line',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: REVIEWER,
  roles: CERTIFIED_ROLES,
  envelopeSchema: {
    data: {
      name: 'Widget C',
      steps: [
        { stationName: GRINDER, role: GRINDER, instructions: 'Grind widget to spec.' },
        { stationName: GLUER, role: GLUER, instructions: 'Bond components. Verify bond strength.' },
      ],
    },
    metadata: { source: 'dashboard' },
  },
  resolverSchema: {
    approved: true,
    revertSteps: 0,
  },
};

const workstationConfig: LTWorkerConfig = {
  description: 'Workstation — child workflow for a single assembly station. Creates escalation, waits for human, signals parent.',
  invocable: false,
  defaultRole: GRINDER,
  roles: [...CERTIFIED_ROLES, GRINDER, GLUER],
  resolverSchema: {
    approved: true,
    station: GRINDER,
  },
};

const printOrderConfig: LTWorkerConfig = {
  description: 'Print order — the enqueuer. Writes the order\'s insole escalations as one origin group (capability + jeopardy facets in metadata), then parks until the print farm prints them all and wakes it. Diabetic orders route to an isolated role queue.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: PRINT_FARM_STANDARD,
  roles: [PRINT_FARM_DIABETIC, PRINT_FARM_STANDARD],
  envelopeSchema: {
    data: {
      customerId: 'acme',
      diabetic: false,
      filament: 'pla',
      sizeClass: 'standard',
      approvedAt: 0,
      mustCompleteBy: 0,
      units: [{ side: 'L' }, { side: 'R' }, { side: 'L' }, { side: 'R' }],
    },
    metadata: { source: 'dashboard' },
  },
};

const printerConfig: LTWorkerConfig = {
  description: 'Printer — a durable workflow for one machine. It advertises itself as an escalation (ready/needs-filament), waits to be claimed, and advances its lifecycle on the run outcome: 3 runs between filament refills, end-of-life at 10 runs. The fleet\'s whole story is a query over these adverts.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: PRINTER_POOL_STANDARD,
  roles: [PRINTER_POOL_DIABETIC, PRINTER_POOL_STANDARD],
  envelopeSchema: {
    data: { printerId: 'printer-1', diabetic: false, filament: 'pla', sizeClass: 'standard' },
    metadata: { source: 'dashboard' },
  },
};

const printBrokerConfig: LTWorkerConfig = {
  description: 'Print broker — the market maker, one singleton per fleet. Queries available printer adverts (supply), claims a printer and a matching complete order (demand) by capability in jeopardy order, prints in parallel, and resolves both. Throttles when idle and continueAsNew\'s to run durably forever.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: PRINTER_POOL_STANDARD,
  roles: [PRINTER_POOL_DIABETIC, PRINTER_POOL_STANDARD, PRINT_FARM_DIABETIC, PRINT_FARM_STANDARD, PRINT_FARMER_DIABETIC, PRINT_FARMER_STANDARD],
  envelopeSchema: {
    data: { diabetic: false, tickSeconds: 1, idleTickSeconds: 5 },
    metadata: { source: 'dashboard' },
  },
};

const farmTechnicianConfig: LTWorkerConfig = {
  description: 'Farm technician — resolves printer needs-filament adverts ("added filament"), one singleton per fleet. The human stand-in; in production a dashboard operator claims and resolves these.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: PRINTER_POOL_STANDARD,
  roles: [PRINTER_POOL_DIABETIC, PRINTER_POOL_STANDARD],
  envelopeSchema: {
    data: { diabetic: false, tickSeconds: 1, idleTickSeconds: 5 },
    metadata: { source: 'dashboard' },
  },
};

const farmInspectorConfig: LTWorkerConfig = {
  description: 'Farm inspector — the farmer. Signs off completed orders: resolves each order-done signoff escalation the broker raises after a print finishes, which wakes the order. The human stand-in; in production a dashboard operator inspects and signs off. One singleton per fleet.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: PRINT_FARMER_STANDARD,
  roles: [PRINT_FARMER_DIABETIC, PRINT_FARMER_STANDARD],
  envelopeSchema: {
    data: { diabetic: false, tickSeconds: 1, idleTickSeconds: 5 },
    metadata: { source: 'dashboard' },
  },
};

const printShiftConfig: LTWorkerConfig = {
  description:
    'Print shift — the entry target. One click runs the whole farm end to end: it powers on the fleet (a near-EOL machine and a fresh one) plus the dispatcher, technician, and inspector, then feeds 12 orders through in three flavor waves — priority (a key-account order jumps the queue), a defect (the fixpoint loop reprints it), and a closing run that drives the refills and a retirement. The dispatcher works the floor until it is idle and the shift drains; idle machines are then powered down so nothing lingers. The whole run is a query over the escalation trail: what was intended, what happened, how long each print took, what was retried.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: PRINT_FARM_STANDARD,
  roles: [
    PRINT_FARM_DIABETIC,
    PRINT_FARM_STANDARD,
    PRINTER_POOL_DIABETIC,
    PRINTER_POOL_STANDARD,
    PRINT_FARMER_DIABETIC,
    PRINT_FARMER_STANDARD,
  ],
  envelopeSchema: {
    data: { diabetic: false, idleTickSeconds: 1, maxIdleRuns: 12, waveGapSeconds: 1 },
    metadata: { source: 'dashboard' },
  },
};

const orthoPipelineConfig: LTWorkerConfig = {
  description:
    'Ortho pipeline — MCP-operable 8-stage manufacturing workflow (design → review → print → grind → glue → finish → qa → ship). Each stage creates an escalation atomically via conditional and suspends; resolving via ortho_complete_stage auto-resumes the next stage. Drive the full order lifecycle with AI or human operators.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: REVIEWER,
  roles: [...CERTIFIED_ROLES, 'design', 'review', 'print', 'grind', 'glue', 'finish', 'qa', 'ship'],
  envelopeSchema: {
    data: { order_id: 'ORD-001', item_type: 'insole-standard' },
    metadata: { source: 'dashboard' },
  },
  // No resolverSchema — each stage role declares its own form_schema in seed-ortho.ts.
  // The dashboard cascade: metadata.form_schema > workflow resolver_schema > role form_schema.
  // For ortho, role form_schema is the source of truth, picked up automatically.
};

const printerTwinConfig: LTWorkerConfig = {
  description:
    'Printer twin — the digital twin of one REAL machine (Bambu Farm Manager), a poll-driven reconciliation loop that keeps a canonical mirror in sync with the physical printer. A print-servicer registers + binds the unboxed machine, then the twin advertises availability, prints jobs the broker hands off, and reconciles each print to a poll-confirmed terminal (poll is ground truth — offline/stop/reset have no webhook). Every divergence that needs a decision — change filament, inspect a failure, investigate an offline machine, retire — surfaces as an escalation the twin waits on. The hot loop runs inside a proxyActivity (no durable sleep) and the twin continues via startChild links.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: PRINT_SERVICER,
  roles: [PRINT_ONBOARDER, PRINT_SERVICER, PRINTER_FLEET],
  // Registered, never certified — configs with roles derive certified=true otherwise.
  certified: false,
  envelopeSchema: {
    data: { printerId: 'printer-01', operatorId: '' },
    metadata: { source: 'dashboard' },
  },
};

const twinOrderConfig: LTWorkerConfig = {
  description:
    'Twin order — demand for the twin fleet. Writes one print-job escalation per unit as one origin group (filament + required capabilities as facets, a signed gcode URL per unit), then parks until the broker settles the whole set and reports every unit\'s outcome.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: PRINT_JOBS,
  roles: [PRINT_JOBS],
  certified: false,
  envelopeSchema: {
    data: {
      filament: 'pla',
      require: { xl: false, pdac: false, soft: false },
      units: [{ gcodeUrl: 'https://example.com/unit-0.gcode' }, { gcodeUrl: 'https://example.com/unit-1.gcode' }],
      operatorId: '',
    },
    metadata: { source: 'dashboard' },
  },
};

const twinBrokerConfig: LTWorkerConfig = {
  description:
    'Twin broker — the market maker at the physical boundary, one singleton. Claims demand sized to ready supply, locks each order\'s printer SET all-or-nothing, and hands each twin its job by resolving its advert. The twin itself drives the physical print (poll-reconciled to a terminal) and reports back; the broker harvests those reports and settles the order. Throttles when idle and continueAsNew\'s to run durably.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: PRINTER_FLEET,
  roles: [PRINTER_FLEET, PRINT_JOBS],
  certified: false,
  envelopeSchema: {
    data: { brokerId: '', tickSeconds: 1, idleTickSeconds: 5, maxIdleRuns: 60 },
    metadata: { source: 'dashboard' },
  },
};

const machineUnitRouteConfig: LTWorkerConfig = {
  description:
    'Machine unit route: one set of units through a sequence of stations. Each hop parks a handoff escalation on the receiving machine\'s role, which the fleet\'s gateway dispatches, claims and resolves over MQTT as the machine; the last hop is a person receiving the units. A hop that ends without a receipt asks the fleet\'s operator to retry it, finish the units by hand, or scrap them.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: LINE_ROLE.OPERATOR,
  certified: false,
  envelopeSchema: {
    data: {
      siteId: 'site-1',
      lineId: 'line-1',
      routeKey: 'U-0001',
      orderRef: 'ORD-0001',
      units: [{ unitId: 'U-0001', carrierId: 'CR-0001' }],
      steps: [
        { machineId: 'press-01', process: 'bond', recipe: { id: 'RCP-BOND-A', version: '2' } },
        { machineId: 'cut-01', process: 'trim', recipe: { id: 'RCP-TRIM-A', version: '1' } },
        { machineId: 'inspect-01', process: 'inspect', recipe: { id: 'RCP-INSPECT-A', version: '1' } },
      ],
      handoffTimeout: '30m',
    },
    metadata: { source: 'dashboard' },
  },
};

const machineCommandConfig: LTWorkerConfig = {
  description:
    'Machine command: ask one machine to start, stop, pause, resume or change over. Parks a machine-command row on the machine\'s role; the machine gateway sends the command and resolves the row with the machine\'s reply.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: LINE_ROLE.OPERATOR,
  certified: false,
  envelopeSchema: {
    data: { siteId: 'site-1', lineId: 'line-1', machineId: 'press-01', role: 'line-bond', requestKey: 'C-0001', op: 'pause', args: {} },
    metadata: { source: 'dashboard' },
  },
};

const watchMachineConfig: LTWorkerConfig = {
  description:
    'Watch a machine: park a machine-watch row on its role and sleep. The machine gateway adds the events the watch takes, keeps its aggregates, and resolves the row when its until holds.',
  invocable: true,
  invocationRoles: INVOCATION_ROLES,
  defaultRole: LINE_ROLE.OPERATOR,
  certified: false,
  envelopeSchema: {
    data: {
      siteId: 'site-1', lineId: 'line-1', machineId: 'press-01', role: 'line-bond', requestKey: 'W-0001',
      spec: { take: { started: {}, progress: { step: 25 } }, aggregate: { percent: { from: 'progress.percent', reduce: 'latest' } }, until: { on: ['finished', 'withdrawn'] } },
    },
    metadata: { source: 'dashboard' },
  },
};

const fleetToolsConfig: LTWorkerConfig = {
  description: 'Four tools for one machine. Pick the tool; the form shows only its knobs.',
  icon: WORKFLOW_ICONS.WRENCH,
  invocable: true,
  invocationRoles: [...INVOCATION_ROLES, PRINTER_FLEET, PRINT_SERVICER],
  envelopeSchema: { data: {}, metadata: FLEET_TOOLS_ENVELOPE_METADATA },
  inputSchema: FLEET_TOOLS_INPUT_SCHEMA,
  inputLookups: [FLEET_SERIALS_LOOKUP, FLEET_MATERIALS_LOOKUP],
};

// ── Worker exports ──────────────────────────────────────────────────────────

/**
 * Example workers that ship with Long Tail.
 * Each worker's `config` block auto-seeds its dashboard profile at startup.
 * Enable via `examples: true` in the start config.
 */
export const exampleWorkers = [
  { taskQueue: 'long-tail-examples', workflow: reviewContentWorkflow.reviewContent, config: reviewContentConfig },
  { taskQueue: 'long-tail-examples', workflow: kitchenSinkWorkflow.kitchenSink, config: kitchenSinkConfig },
  { taskQueue: 'long-tail-examples', workflow: basicEchoWorkflow.basicEcho, config: basicEchoConfig },
  { taskQueue: 'long-tail-examples', workflow: assemblyLineWorkflow.assemblyLine, config: assemblyLineConfig },
  { taskQueue: 'long-tail-examples', workflow: workstationWorkflow.workstation, config: workstationConfig },
  { taskQueue: 'long-tail-examples', workflow: stepIteratorWorkflow.stepIterator, config: stepIteratorConfig },
  { taskQueue: 'long-tail-examples', workflow: reverterWorkflow.reverter, config: reverterConfig },
  { taskQueue: 'long-tail-examples', workflow: basicSignalWorkflow.basicSignal, config: basicSignalConfig },
  { taskQueue: 'long-tail-examples', workflow: efficientSignalWorkflow.efficientSignal, config: efficientSignalConfig },
  { taskQueue: 'long-tail-examples', workflow: batchSignalWorkflow.batchSignal, config: batchSignalConfig },
  { taskQueue: 'long-tail-examples', workflow: batchFanoutWorkflow.batchFanout, config: batchFanoutConfig },
  { taskQueue: 'long-tail-examples', workflow: batchFanoutWorkflow.batchFanoutChild, config: batchFanoutChildConfig },
  { taskQueue: 'long-tail-examples', workflow: rollupBinWorkflow.rollupBin, config: rollupBinConfig },
  { taskQueue: 'long-tail-examples', workflow: rollupBinWorkflow.rollupMember, config: rollupMemberConfig },
  { taskQueue: 'long-tail-examples', workflow: consolidationWorkflow.consolidationOrder, config: consolidationOrderConfig },
  { taskQueue: 'long-tail-examples', workflow: consolidationWorkflow.consolidationBin, config: consolidationBinConfig },
  { taskQueue: 'long-tail-examples', workflow: checklistConfirmationWorkflow.checklistConfirmation, config: checklistConfirmationConfig },
  { taskQueue: 'long-tail-examples', workflow: relabelWorkflow.relabel, config: relabelConfig },
  { taskQueue: 'long-tail-examples', workflow: documentIntakeWorkflow.documentIntake, config: documentIntakeConfig },
  { taskQueue: 'long-tail-examples', workflow: prescriptionReviewWorkflow.prescriptionReview, config: prescriptionReviewConfig },
  { taskQueue: 'long-tail-examples', workflow: constraintFormWorkflow.constraintForm, config: constraintFormConfig },
  { taskQueue: 'long-tail-examples', workflow: parameterizedFormWorkflow.parameterizedForm, config: parameterizedFormConfig },
  { taskQueue: 'long-tail-examples', workflow: lookupCascadeWorkflow.lookupCascade, config: lookupCascadeConfig },
  { taskQueue: 'long-tail-examples', workflow: richFormWorkflow.richForm, config: richFormConfig },
  { taskQueue: 'long-tail-examples', workflow: acmeStationsWorkflow.acmeWidget, config: acmeWidgetConfig },
  { taskQueue: 'long-tail-examples', workflow: relatedEscalationsWorkflow.relatedEscalationsWorkflow, config: relatedEscalationsConfig },
  { taskQueue: 'long-tail-examples', workflow: relatedEscalationsWorkflow.relPlateWorkflow, config: relPlateConfig },
  { taskQueue: 'long-tail-examples', workflow: transitionChainWorkflow.transitionChain, config: transitionChainConfig },
  { taskQueue: 'long-tail-examples', workflow: policyDocumentWorkflow.policyDocument, config: policyDocumentConfig },
  { taskQueue: 'long-tail-examples', workflow: printRoutingWorkflow.printOrder, config: printOrderConfig },
  { taskQueue: 'long-tail-examples', workflow: printRoutingWorkflow.printer, config: printerConfig },
  { taskQueue: 'long-tail-examples', workflow: printRoutingWorkflow.printBroker, config: printBrokerConfig },
  { taskQueue: 'long-tail-examples', workflow: printRoutingWorkflow.farmTechnician, config: farmTechnicianConfig },
  { taskQueue: 'long-tail-examples', workflow: printRoutingWorkflow.farmInspector, config: farmInspectorConfig },
  { taskQueue: 'long-tail-examples', workflow: printRoutingWorkflow.printShift, config: printShiftConfig },
  { taskQueue: 'long-tail-examples', workflow: orthoPipelineWorkflow.orthoPipeline, config: orthoPipelineConfig },
  { taskQueue: 'long-tail-examples', workflow: printerTwinWorkflow.printerTwin, config: printerTwinConfig },
  { taskQueue: 'long-tail-examples', workflow: printerTwinWorkflow.twinOrder, config: twinOrderConfig },
  { taskQueue: 'long-tail-examples', workflow: printerTwinWorkflow.twinBroker, config: twinBrokerConfig },
  { taskQueue: 'long-tail-examples', workflow: fleetToolsWorkflow.fleetTools, config: fleetToolsConfig },
  { taskQueue: 'long-tail-examples', workflow: machineLineWorkflow.machineUnitRoute, config: machineUnitRouteConfig },
  { taskQueue: 'long-tail-examples', workflow: machineLineWorkflow.machineCommand, config: machineCommandConfig },
  { taskQueue: 'long-tail-examples', workflow: machineLineWorkflow.watchMachine, config: watchMachineConfig },
];
