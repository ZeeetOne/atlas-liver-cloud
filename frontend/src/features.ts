/**
 * UI feature switches.
 *
 * SHOW_UNCERTAINTY: the uncertainty map overlay/download and the confidence numbers. The backend still
 * produces them (results/{id}/uncertainty.nii.gz, summary.confidence); this only hides them in the UI.
 * Disabled for now because the reference model repo has no such output. Set to true to bring it back.
 */
export const SHOW_UNCERTAINTY = false
