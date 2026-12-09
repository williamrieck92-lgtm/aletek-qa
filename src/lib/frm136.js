// BDB-AUS-ALK-FRM-136 Fabrication Quality Check Record, V1 (2026-10-23), as the in-process job template.
// Each stage ends in a hold point. Line fields:
//   measures  – values to record before the line can pass ({ key, label, unit, text? })
//   photo     – at least one photo needed to pass
//   optional  – Not applicable allowed without a reason
//   needsCal  – job field holding the tool calibration due date; overdue → can't pass
//   source    – stage 7 only: how the app works the line out
const mm = (key, label) => ({ key, label, unit: 'mm' });

export const FRM136_V1 = {
  rev: 1,
  form: 'BDB-AUS-ALK-FRM-136 V1',
  stages: [
    { n: 1, title: 'Processing (nest, cut, press)', lines: [
      { key: '1.1', text: 'Drawing revision matches work order before nesting', accept: 'Nest file rev = drawing rev recorded in Job identification' },
      { key: '1.2', text: 'Material grade and thickness correct', accept: 'Matches drawing; record heat / batch no.', measures: [{ key: 'heat', label: 'Heat / batch no.', unit: '', text: true }] },
      { key: '1.3', text: 'Laser cut quality', accept: 'No dross, burn-through or bevel; key dimension measured', measures: [mm('dim', 'Key dimension')] },
      { key: '1.4', text: 'Pressed parts correct to drawing / template', accept: 'Profile sits flush on template; no cracking at bends', optional: true },
      { key: '1.5', text: 'Photo of pressed part on template', accept: 'Photo taken', photo: true, optional: true },
      { key: '1.6', text: 'All parts picked and placed on rack in schedule order', accept: 'Part count matches cut list; rack labelled with STK no.' },
    ] },
    { n: 2, title: 'Filter and DPF traceability (filter / DPF builds only)', naStage: true, filters: true,
      fields: [{ key: 'dpfSerial', label: 'DPF serial no. (if fitted)', type: 'text' }],
      lines: [
        { key: '2.1', text: 'Supplier badges removed from all filters', accept: 'Serial numbers recorded in the filter table before badge removal' },
        { key: '2.2', text: 'Aletek badge fitted and flow direction correct', accept: 'Arrow matches inlet → outlet on drawing', photo: true },
      ] },
    { n: 3, title: 'Preparation', lines: [
      { key: '3.1', text: 'Drawing revision matches work order', accept: 'Same rev as Job identification; no ECR pending' },
      { key: '3.2', text: 'All parts picked and correct to drawing', accept: 'Part count and part nos. match drawing BOM' },
      { key: '3.3', text: 'Correct jig selected', accept: 'Jig ID matches drawing / part no.', measures: [{ key: 'jig', label: 'Jig ID', unit: '', text: true }] },
      { key: '3.4', text: 'Badge number correct', accept: 'Matches drawing and work order' },
      { key: '3.5', text: 'Rolling complete to dimensions', accept: 'Diameter measured', measures: [mm('dia', 'Diameter')], optional: true },
      { key: '3.6', text: 'Donuts cut to dimensions and cleaned', accept: 'OD / ID measured', measures: [mm('od', 'OD'), mm('id', 'ID')], optional: true },
      { key: '3.7', text: 'Bandsaw cuts complete to dimensions', accept: 'Lengths within drawing tolerance', optional: true },
      { key: '3.8', text: 'Expanded tube complete to dimensions', accept: 'Expanded OD measured', measures: [mm('od', 'Expanded OD')], optional: true },
      { key: '3.9', text: 'Flex cut complete to dimensions', accept: 'Length measured', measures: [mm('len', 'Length')], optional: true },
      { key: '3.10', text: 'Insulation cut to dimensions', accept: 'Type and thickness match drawing', optional: true },
      { key: '3.11', text: 'Bead roll / drill press / dished ends complete', accept: 'Features present and positioned per drawing', optional: true },
      { key: '3.12', text: 'Sharp edges removed from exposed parts', accept: 'No burrs by gloved-hand check' },
      { key: '3.13', text: 'Bellows and filters checked', accept: 'No damage; photo taken', photo: true, optional: true },
      { key: '3.14', text: 'All prep complete and marked off on schedule', accept: 'Schedule updated' },
    ] },
    { n: 4, title: 'Fabrication',
      fields: [{ key: 'welder', label: 'Welder name / ID', type: 'text' }, { key: 'wps', label: 'WPS no.', type: 'text' }],
      lines: [
        { key: '4.1', text: 'All parts correct to drawing – check before fabrication starts', accept: 'Fit-up confirmed against drawing' },
        { key: '4.2', text: 'Internal welding complete', accept: 'Visual: no cracks, porosity or undercut; photo taken', photo: true },
        { key: '4.3', text: 'Insulation installed', accept: 'Type and thickness per drawing, no gaps or compression', optional: true },
        { key: '4.4', text: 'Photo of unit in jig and out of jig', accept: 'Photos of the unit in and out of the jig', photo: true },
        { key: '4.5', text: 'Lifting lugs fully welded', accept: 'Full-length fillet both sides, no visible defects', optional: true },
        { key: '4.6', text: 'Name badge, flow direction and 6 mm hole', accept: 'Badge details correct; flow arrow correct; 6 mm hole drilled at drawing position' },
        { key: '4.7', text: 'Filter / DPF flow direction correct (NA if none fitted)', accept: 'Inlet / outlet per drawing; photo taken', photo: true, optional: true },
        { key: '4.8', text: 'All parts added; overall dimensions to drawing', accept: 'Overall L × W × H measured', measures: [mm('l', 'L'), mm('w', 'W'), mm('h', 'H')] },
        { key: '4.9', text: 'Unit free of sharp edges', accept: 'No burrs by gloved-hand check' },
      ] },
    { n: 5, title: 'Final weld out', lines: [
      { key: '5.1', text: 'All fabrication and welding complete', accept: 'No unwelded joints against drawing weld map' },
      { key: '5.2', text: 'Weld type and size as per drawing symbols', accept: 'Fillet / butt sizes gauged on sample welds', measures: [mm('size', 'Weld size')] },
      { key: '5.3', text: 'Visual weld inspection', accept: 'No cracks, porosity, undercut or incomplete fusion' },
      { key: '5.4', text: 'Weld spatter removed; final clean-up done', accept: 'No spatter, slag or loose debris inside or out' },
      { key: '5.5', text: 'STK no. and part no. marked in paint pen', accept: 'Legible; matches Job identification' },
      { key: '5.6', text: 'Unit weighed; weight marked in paint pen', accept: 'Weight and scale ID recorded', measures: [{ key: 'kg', label: 'Weight', unit: 'kg' }, { key: 'scale', label: 'Scale ID', unit: '', text: true }] },
      { key: '5.7', text: 'Photo of completed unit', accept: 'Photo taken', photo: true },
    ] },
    { n: 6, title: 'Pickle and assemble',
      fields: [{ key: 'torqueId', label: 'Torque wrench ID', type: 'text' }, { key: 'calDue', label: 'Calibration due', type: 'date' }],
      lines: [
        { key: '6.1', text: 'Pickling complete', accept: 'No heat tint remaining; even finish on all welds' },
        { key: '6.2', text: 'Pickling paste neutralised and rinsed off', accept: 'No residue; surface dry before assembly' },
        { key: '6.3', text: 'All parts assembled as per drawing', accept: 'Orientation and gaskets per drawing' },
        { key: '6.4', text: 'All bolts torqued and marked with paint pen', accept: 'Specified torque recorded; every bolt has a torque stripe', measures: [{ key: 'nm', label: 'Specified torque', unit: 'Nm' }], needsCal: 'calDue', optional: true },
        { key: '6.5', text: 'Bolts tack welded where drawing requires', accept: 'Tack present where specified, otherwise NA', optional: true },
        { key: '6.6', text: 'Photo of completed unit', accept: 'Photo taken', photo: true },
      ] },
    { n: 7, title: 'Final inspection and release', final: true, lines: [
      { key: '7.1', text: 'Hold points 1–6 all signed by both operator and verifier', source: 'auto-holds' },
      { key: '7.2', text: 'Every line item has a result, name and date (no blanks)', source: 'auto-lines' },
      { key: '7.3', text: 'All required photos saved', source: 'auto-photos' },
      { key: '7.4', text: 'All NCRs for this unit closed or dispositioned', source: 'auto-ncrs' },
      { key: '7.5', text: 'Final visual: serial, badge, flow direction, markings and finish acceptable', source: 'eol' },
      { key: '7.6', text: 'Unit marked off on schedule', source: 'manual' },
    ] },
  ],
};
