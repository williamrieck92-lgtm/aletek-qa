// Starting lists. Everything here can be changed in Settings; changes are saved as settings records.
// No staff names here: the repo is public. People lists are filled by the importer or in Settings.
export const SITES = [{ code: 'BDB', name: 'Bundaberg' }, { code: 'ELP', name: 'El Paso' }];
export const AREAS = [{ code: 'blankets', name: 'Blankets' }, { code: 'fab', name: 'Fabrication' }];
export const AREAS_BY_SITE = { BDB: ['blankets', 'fab'], ELP: ['blankets'] };
export const DEFAULT_SHIFTS = { BDB: ['A Day', 'B Day', 'Combined'], ELP: ['Day', 'Night'] };
export const NO_INITIALS = 'No initials';

const c = (key, label, mode, optional = false) => ({ key, label, mode, optional, active: true });

// Order = the column order of the Excel checklists (the importer relies on it).
export const DEFAULT_CHECKS = {
  blankets: [
    c('folds', 'Folds', 'Folds'), c('foldSize', 'Fold size', 'Folds'), c('sewCuts', 'Sew & Cuts', 'Sew & Cuts'),
    c('topSew', 'Top sew', 'Top Sew'), c('panelSize', 'Panel size', 'Panel size'), c('pins', 'Pins', 'Pinning'),
    c('insulation', 'Insulation', 'Insulation'), c('backstitching', 'Backstitching', 'Backstitching'), c('threads', 'Threads', 'Threads'),
    c('joins', 'Joins', 'Joining', true), c('sewLines', 'Sew lines', 'Sew Lines', true), c('cables', 'Cables', 'Cables/Wire', true),
    c('binding', 'Binding tape', 'White Tape / Binding', true), c('etching', 'Etching', 'Etching'), c('material', 'Material quality', 'Material'),
  ],
  fab: [
    c('weldSpatter', 'Weld spatter', 'Welding'), c('pinHoles', 'Pin holes', 'Welding'), c('badge', 'Correct badge', 'Badge & marking'),
    c('breather', 'Breather hole', 'Breather hole'), c('pickle', 'Pickle', 'Finish', true), c('antiSeize', 'Anti-seize', 'Finish', true),
    c('dints', 'Dints / damage', 'Finish'), c('qaSheet', 'QA sheet', 'Documentation'), c('materialFab', 'Material correct to drawing', 'Dimensions & fit'),
    c('dimensions', 'Correct dimensions', 'Dimensions & fit'), c('qcPhotos', 'QC photos', 'Documentation'), c('missedWelds', 'Missed welds', 'Welding'),
    c('assembly', 'Assembly', 'Assembly'),
  ],
};

const m = (name, minors) => ({ name, active: true, minors: minors.map((n) => ({ name: n, active: true })) });

export const DEFAULT_MODES = {
  blankets: [
    m('Folds', ['Material not caught in fold', 'In too far on fold', 'Wrong fold size', 'Traintracks', 'Fold not sewn down']),
    m('Sew & Cuts', ['Sew & Cut the wrong shape', 'Missing Sew & Cut', 'In too far on Sew & Cut', 'Material not caught in Sew & Cut']),
    m('Top Sew', ['Skipped stitches', 'In too far on top sew', 'Birdsnests', 'Fell off second stitch', 'Missed second stitch']),
    m('Panel size', ['Panel oversize', 'Panel undersize']),
    m('Sew Lines', ['Missed sewline', 'Skipped stitches']),
    m('Insulation', ['Insulation not pushed to the edge', 'Corners not pushed out', 'Corners not locked down']),
    m('Backstitching', ['Not backstitched']),
    m('Threads', ['Loose threads', 'Unpicked threads']),
    m('Joining', ['Not joined in far enough', 'Joined in too far', 'Part not joined', 'Material not caught in join', 'Material not caught in sew together']),
    m('Pinning', ['Missing pin', 'Pin not turned / cut', 'Pin too long', 'Wrong pin type (flat vs spring)']),
    m('Cables/Wire', ['Wrong cable size', 'Cables on wrong side', 'Wire too short', 'Ran over cable']),
    m('White Tape / Binding', ['Missed white tape', 'Binding not sewn down']),
    m('Etching', ['Part not etched', 'Wrong number etched', 'Etch faded', 'Missed turbo badge']),
    m('Material', ['Hole in material']),
    m('Training', []),
  ],
  fab: [
    m('Welding', ['Weld spatter', 'Pin holes / porosity', 'Missed weld', 'Undersize / wrong weld', 'Undercut / crack']),
    m('Badge & marking', ['Wrong badge', 'Missing badge', 'Flow direction wrong', 'STK / part no. not marked']),
    m('Breather hole', ['Missing', 'Wrong position / size']),
    m('Finish', ['Not pickled / heat tint', 'Anti-seize missing', 'Dints / damage', 'Sharp edges']),
    m('Dimensions & fit', ['Out of tolerance', "Doesn't fit jig", 'Wrong material / thickness']),
    m('Assembly', ['Missing part', 'Wrong orientation', 'Bolts not torqued / marked']),
    m('Documentation', ['QA sheet incomplete', 'QC photos missing']),
  ],
};

export const settingsId = (site, area) => `settings:${site}:${area}`;

export function defaultSettings(site, area) {
  return {
    id: settingsId(site, area), kind: 'settings', site, area, date: '', rev: 0,
    checks: structuredClone(DEFAULT_CHECKS[area]),
    modes: structuredClone(DEFAULT_MODES[area]),
    people: [],
    shifts: [...(DEFAULT_SHIFTS[site] || ['Day'])],
    photoRequiredOnFail: false,
    history: [],
  };
}
