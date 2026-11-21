import { call, put, takeLatest, fork, type SagaGenerator } from "typed-redux-saga";

import { push } from "redux-first-history";
import * as types from "../../constants/ActionTypes";
import ProvidersService from "../../services/ProvidersService";
import { getSettingsFromLiveStore } from "../selectors";
import { storeMediaAction } from "../../stores/livestore/actions/media";

// Going to search results page
export function* goToSearchResults(): SagaGenerator<void> {
  yield* put(push("/search-results"));
}

// Handle every provider as independent thread; each provider's results are
// stored in one library transaction.
function* performSingleProviderSearch(
  searchTerm: string,
  provider: string
): SagaGenerator<void> {
  try {
    const settings = getSettingsFromLiveStore();
    const providerService = new ProvidersService(settings);
    
    const searchResults = yield* call(
      providerService.searchForProvider,
      searchTerm,
      provider
    );
    if (searchResults && searchResults.length > 0) {
      yield* call(storeMediaAction, searchResults);
    }
  } catch (e: unknown) {
    console.error(`[Search Saga] Error searching provider ${provider}:`, e);
    yield* put({ type: types.SEARCH_REJECTED, message: e instanceof Error ? e.message : String(e) });
  }
}

type SearchAction = {
  type: string;
  searchTerm: string;
  searchType?: string;
  noRedirect?: boolean;
};

// Handling search saga
export function* search(action: SearchAction): SagaGenerator<void> {
  const searchTerm = action.searchTerm;
  const redirect = !action.noRedirect;

  // Get settings from LiveStore
  const settings = getSettingsFromLiveStore();
  if (!settings?.providers) {
    yield* put({ type: types.SEARCH_FINISHED, searchTerm });
    return;
  }

  const providersService = new ProvidersService(settings);
  const enabledProviders = Object.keys(providersService.providers);

  // Redirect to search results page to show local results immediately
  // (LiveStore hooks will handle displaying local matches)
  if (redirect) {
    yield* call(goToSearchResults);
  }

  // Then search in providers: fork each one in parallel (non-blocking)
  for (const provider of enabledProviders) {
    yield* fork(performSingleProviderSearch, searchTerm, provider);
  }

  yield* put({
    type: types.SEARCH_FINISHED,
    searchTerm,
  });
  
  yield* put({
    type: types.SEND_NOTIFICATION,
    notification: "notifications.search.finished",
  });
}

// Binding actions to sagas
function* searchSaga(): SagaGenerator<void> {
  yield* takeLatest(types.START_SEARCH, search);
}

export default searchSaga;
