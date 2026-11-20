/**
 * Sentinel id that matches no row.
 *
 * Queries are built eagerly, so a hook whose filter is absent still needs a
 * query to run. Comparing against this id returns nothing and keeps the hook
 * order stable.
 */
export const NO_MATCH_ID = '__NONE__'
