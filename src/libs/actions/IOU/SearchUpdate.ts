import type {SearchFilterKey, SearchQueryJSON} from '@components/Search/types';

import {getTransactionDisplayAmount, isExpenseReport, isOptimisticPersonalDetail} from '@libs/ReportUtils';
import {buildCannedSearchQuery, buildSearchQueryJSON, buildSearchQueryString, getCurrentSearchQueryJSON, getFilterFromQuery} from '@libs/SearchQueryUtils';
import {expenseStatusActionMapping, getSuggestedSearches, isEligibleForStatus} from '@libs/SearchSuggestionUtils';
import type {SearchGroupKey} from '@libs/SearchUIUtils';
import {getCurrency, getMerchant} from '@libs/TransactionUtils';
import {isInvalidMerchantValue} from '@libs/ValidationUtils';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import type * as OnyxTypes from '@src/types/onyx';
import type {Participant} from '@src/types/onyx/IOU';
import type * as OnyxCommon from '@src/types/onyx/OnyxCommon';
import type {CurrentUserPersonalDetails} from '@src/types/onyx/PersonalDetails';
import type {OnyxData} from '@src/types/onyx/Request';
import type {SearchResultDataType} from '@src/types/onyx/SearchResults';

import type {NullishDeep, OnyxEntry, OnyxUpdate} from 'react-native-onyx';

import Onyx from 'react-native-onyx';

import {getAllSnapshots, getCurrentUserPersonalDetails} from './index';

// The Spend footer's selections restrict nothing — they pick which figures the footer prints — so the query is judged
// as if they were not there, and a new expense still lands on the list, which matters most offline.
const FOOTER_FILTER_KEYS = new Set<SearchFilterKey>([
    CONST.SEARCH.SYNTAX_FILTER_KEYS.FOOTER_COUNT,
    CONST.SEARCH.SYNTAX_FILTER_KEYS.FOOTER_TOTAL,
    CONST.SEARCH.SYNTAX_FILTER_KEYS.FOOTER_CURRENCY,
]);
type GetSearchOnyxUpdateParams = {
    transaction: OnyxTypes.Transaction;
    participant?: Participant;
    currentUserPersonalDetails?: CurrentUserPersonalDetails;
    iouReport?: OnyxEntry<OnyxTypes.Report>;
    iouAction?: OnyxEntry<OnyxTypes.ReportAction>;
    policy?: OnyxEntry<OnyxTypes.Policy>;
    isFromOneTransactionReport?: boolean;
    isInvoice?: boolean;
    transactionThreadReportID: string | undefined;
    previousMoneyRequestAction?: {
        reportID: string;
        reportActionID: string;
    };
    /** Shared across expenses in a single move so each snapshot receives each policy once. */
    writtenSnapshotPolicyKeys?: Set<string>;
};

//  Determines whether the current search results should be optimistically updated
function shouldOptimisticallyUpdateSearch(
    currentSearchQueryJSON: Readonly<SearchQueryJSON>,
    iouReport: OnyxEntry<OnyxTypes.Report>,
    isInvoice: boolean | undefined,
    currentUserAccountID: number,
    transaction?: OnyxEntry<OnyxTypes.Transaction>,
) {
    if (
        currentSearchQueryJSON.type !== CONST.SEARCH.DATA_TYPES.INVOICE &&
        currentSearchQueryJSON.type !== CONST.SEARCH.DATA_TYPES.EXPENSE &&
        currentSearchQueryJSON.type !== CONST.SEARCH.DATA_TYPES.EXPENSE_REPORT
    ) {
        return false;
    }

    const currentSearchPolicyIDs = getFilterFromQuery(currentSearchQueryJSON, CONST.SEARCH.SYNTAX_FILTER_KEYS.POLICY_ID);
    if (currentSearchPolicyIDs.value?.length) {
        if (!iouReport?.policyID) {
            if (!currentSearchPolicyIDs.isNegated) {
                return false;
            }
        } else if (!currentSearchPolicyIDs.isNegated && !currentSearchPolicyIDs.value.includes(iouReport.policyID)) {
            return false;
        } else if (currentSearchPolicyIDs.isNegated && currentSearchPolicyIDs.value.includes(iouReport.policyID)) {
            return false;
        }
    }

    const shouldOptimisticallyUpdateByStatus = isEligibleForStatus(currentSearchQueryJSON, iouReport, transaction?.reportID);
    if (!shouldOptimisticallyUpdateByStatus) {
        return false;
    }

    // Merchant filters can be checked locally, so matching expenses must not wait for a server response, especially offline.
    const merchantFilters = currentSearchQueryJSON.flatFilters.filter((filter) => filter.key === CONST.SEARCH.SYNTAX_FILTER_KEYS.MERCHANT);
    if (merchantFilters.length) {
        if (!transaction) {
            return false;
        }
        const merchant = getMerchant(transaction).toLowerCase();
        const matchesMerchantFilters = merchantFilters.every(({filters}) => {
            // Values in a positive clause are alternatives; a negated clause must exclude every listed value.
            if (filters.at(0)?.operator === CONST.SEARCH.SYNTAX_OPERATORS.NOT_EQUAL_TO) {
                return filters.every((filter) => merchant !== String(filter.value).toLowerCase());
            }
            return filters.some((filter) => {
                const value = String(filter.value).toLowerCase();
                if (filter.operator === CONST.SEARCH.SYNTAX_OPERATORS.CONTAINS) {
                    return merchant.includes(value);
                }
                return filter.operator === CONST.SEARCH.SYNTAX_OPERATORS.EQUAL_TO && merchant === value;
            });
        });
        if (!matchesMerchantFilters) {
            return false;
        }
    }

    const validSearchTypes =
        (!isInvoice && currentSearchQueryJSON.type === CONST.SEARCH.DATA_TYPES.EXPENSE) ||
        (isInvoice && currentSearchQueryJSON.type === CONST.SEARCH.DATA_TYPES.INVOICE) ||
        (iouReport?.type === CONST.REPORT.TYPE.EXPENSE && currentSearchQueryJSON.type === CONST.SEARCH.DATA_TYPES.EXPENSE_REPORT);

    if (!validSearchTypes) {
        return false;
    }

    const flatFilters = currentSearchQueryJSON.flatFilters.filter((filter) => !FOOTER_FILTER_KEYS.has(filter.key) && filter.key !== CONST.SEARCH.SYNTAX_FILTER_KEYS.MERCHANT);

    // `status` and `policyID` are regular filters now, but they used to be root keys. They are already accounted for by the
    // status/policyID checks above, so they don't count as restrictive flat filters when deciding whether to optimistically update.
    const hasNoFlatFilters = flatFilters.every((filter) => filter.key === CONST.SEARCH.SYNTAX_FILTER_KEYS.STATUS || filter.key === CONST.SEARCH.SYNTAX_FILTER_KEYS.POLICY_ID);

    const onlyFromFilter = flatFilters.length === 1 ? flatFilters.at(0) : undefined;
    const matchesFromQuery: boolean =
        onlyFromFilter?.key === CONST.SEARCH.SYNTAX_FILTER_KEYS.FROM &&
        onlyFromFilter.filters.some((f) => f.operator === CONST.SEARCH.SYNTAX_OPERATORS.EQUAL_TO && String(f.value) === String(currentUserAccountID));

    if (hasNoFlatFilters || matchesFromQuery) {
        return true;
    }

    const suggestedSearches = getSuggestedSearches(currentUserAccountID);
    const submitQueryJSON = suggestedSearches[CONST.SEARCH.SEARCH_KEYS.SUBMIT].searchQueryJSON;
    const approveQueryJSON = suggestedSearches[CONST.SEARCH.SEARCH_KEYS.APPROVE].searchQueryJSON;
    const unapprovedCashSimilarSearchHash = suggestedSearches[CONST.SEARCH.SEARCH_KEYS.UNAPPROVED_CASH].similarSearchHash;

    const matchesSubmitQuery = submitQueryJSON?.similarSearchHash === currentSearchQueryJSON.similarSearchHash && expenseStatusActionMapping[CONST.SEARCH.STATUS.EXPENSE.DRAFTS](iouReport);

    const matchesApproveQuery =
        approveQueryJSON?.similarSearchHash === currentSearchQueryJSON.similarSearchHash && expenseStatusActionMapping[CONST.SEARCH.STATUS.EXPENSE.OUTSTANDING](iouReport);

    const matchesUnapprovedCashQuery =
        unapprovedCashSimilarSearchHash === currentSearchQueryJSON.similarSearchHash &&
        isExpenseReport(iouReport) &&
        (expenseStatusActionMapping[CONST.SEARCH.STATUS.EXPENSE.DRAFTS](iouReport) || expenseStatusActionMapping[CONST.SEARCH.STATUS.EXPENSE.OUTSTANDING](iouReport)) &&
        !!transaction?.reimbursable;

    return matchesSubmitQuery || matchesApproveQuery || matchesUnapprovedCashQuery;
}

/**
 * Returns the queries whose snapshots a new item may have to be added to. `defaultQueryStrings` are the canned queries of
 * the default Spend pages, e.g. `type:expense`. A snapshot normally gets its `search.inputQuery` only from the `search()`
 * action when its page is opened (see Search.ts), so a default page the user never opened before going offline has no
 * recorded query and would stay empty. The canned queries don't depend on a visit, so they are always included.
 */
function getSearchQueriesToUpdate(defaultQueryStrings: string[]): Array<Readonly<SearchQueryJSON>> {
    const queriesByHash = new Map<number, Readonly<SearchQueryJSON>>();
    const addQuery = (queryJSON: Readonly<SearchQueryJSON> | undefined) => {
        if (!queryJSON || queriesByHash.has(queryJSON.hash)) {
            return;
        }
        queriesByHash.set(queryJSON.hash, queryJSON);
    };

    // 1. Always cover the currently-active search query. Its snapshot may not exist yet
    //    (e.g. user opened the filter for the first time while offline), but Onyx MERGE will create it.
    addQuery(getCurrentSearchQueryJSON());

    // 2. Cover every other loaded snapshot, e.g. a `from:<me>` filter that is loaded but not the currently active search.
    //    Each snapshot records the query it was searched with in `search.inputQuery` (see Search.ts), so an evicted snapshot drops out on its own.
    for (const snapshot of Object.values(getAllSnapshots() ?? {})) {
        const inputQuery = snapshot?.search?.inputQuery;
        if (!inputQuery) {
            continue;
        }
        addQuery(buildSearchQueryJSON(inputQuery));
    }

    // 3. Cover the default pages last, so a recorded query is never shadowed by the canned default.
    for (const queryString of defaultQueryStrings) {
        addQuery(buildSearchQueryJSON(queryString));
    }

    return [...queriesByHash.values()];
}

/** Records access together with the snapshots, so a snapshot this batch creates or restores after an eviction always has an access record. */
function buildSnapshotAccessUpdate(hashes: number[]): OnyxUpdate<typeof ONYXKEYS.SEARCH_SNAPSHOT_ACCESS> {
    const lastAccessed = Date.now();
    return {
        onyxMethod: Onyx.METHOD.MERGE,
        key: ONYXKEYS.SEARCH_SNAPSHOT_ACCESS,
        value: Object.fromEntries(hashes.map((hash) => [hash, {lastAccessed}])),
    };
}

function getSearchOnyxUpdate({
    participant,
    transaction,
    iouReport,
    iouAction,
    policy,
    transactionThreadReportID,
    isFromOneTransactionReport,
    isInvoice,
    previousMoneyRequestAction,
    currentUserPersonalDetails: passedCurrentUserPersonalDetails,
    writtenSnapshotPolicyKeys,
}: GetSearchOnyxUpdateParams):
    | {optimisticData: Array<OnyxUpdate<typeof ONYXKEYS.COLLECTION.SNAPSHOT | typeof ONYXKEYS.SEARCH_SNAPSHOT_ACCESS>>; successData: Array<OnyxUpdate<typeof ONYXKEYS.COLLECTION.SNAPSHOT>>}
    | undefined {
    const toAccountID = participant?.accountID;
    // Callers that already have the current user's details (e.g. read from the CurrentUserPersonalDetails context) pass them in.
    // The rest fall back to the Onyx subscription until they are migrated.
    const currentUserPersonalDetails = passedCurrentUserPersonalDetails ?? getCurrentUserPersonalDetails();
    const fromAccountID = currentUserPersonalDetails?.accountID;

    if (toAccountID === undefined || fromAccountID === undefined) {
        return;
    }

    // Common transaction payload merged into every matching snapshot.
    const baseSnapshotData: NullishDeep<SearchResultDataType> = {};
    baseSnapshotData[ONYXKEYS.PERSONAL_DETAILS_LIST] = {
        [toAccountID]: {
            accountID: toAccountID,
            displayName: participant?.displayName,
            login: participant?.login,
        },
        [fromAccountID]: {
            accountID: fromAccountID,
            avatar: currentUserPersonalDetails?.avatar,
            displayName: currentUserPersonalDetails?.displayName,
            login: currentUserPersonalDetails?.login,
        },
    };
    const hasGenuineModifiedMerchant = !!transaction.modifiedMerchant && !isInvalidMerchantValue(transaction.modifiedMerchant);
    baseSnapshotData[`${ONYXKEYS.COLLECTION.TRANSACTION}${transaction.transactionID}`] = {
        ...(transactionThreadReportID && {transactionThreadReportID}),
        ...(isFromOneTransactionReport && {isFromOneTransactionReport}),
        ...transaction,
        // Onyx.merge can't clear a key by spreading `undefined`, so a stale snapshot `modifiedMerchant` (e.g. the
        // `(none)`/`Expense` placeholder a self-DM split inherits) would win over `merchant` in `isMerchantMissing`
        // and show a false "Missing Merchant". Clear it with `''` unless it's a genuine user edit (#99500).
        modifiedMerchant: hasGenuineModifiedMerchant ? transaction.modifiedMerchant : '',
        modifiedAmount: transaction.modifiedAmount ?? '',
        modifiedCurrency: transaction.modifiedCurrency ?? '',
        modifiedCreated: transaction.modifiedCreated ?? transaction.created,
    };
    if (iouReport) {
        baseSnapshotData[`${ONYXKEYS.COLLECTION.REPORT}${iouReport.reportID}`] = iouReport;
    }
    if (iouAction?.reportActionID) {
        const actionReportID = iouReport?.reportID ?? iouAction.reportID;
        if (actionReportID && actionReportID !== CONST.REPORT.UNREPORTED_REPORT_ID) {
            baseSnapshotData[`${ONYXKEYS.COLLECTION.REPORT_ACTIONS}${actionReportID}`] = {[iouAction.reportActionID]: iouAction};
        }
    }
    if (previousMoneyRequestAction) {
        baseSnapshotData[`${ONYXKEYS.COLLECTION.REPORT_ACTIONS}${previousMoneyRequestAction.reportID}`] = {
            [previousMoneyRequestAction.reportActionID]: {
                originalMessage: {
                    IOUTransactionID: null,
                },
            },
        };
    }

    const isOptimisticToAccountData = isOptimisticPersonalDetail(toAccountID);
    const optimisticData: Array<OnyxUpdate<typeof ONYXKEYS.COLLECTION.SNAPSHOT>> = [];
    const successData: Array<OnyxUpdate<typeof ONYXKEYS.COLLECTION.SNAPSHOT>> = [];
    const writtenHashes = new Set<number>();
    const allSnapshots = getAllSnapshots() ?? {};

    // A filtered view may first match a later expense. Track actual writes so it and each grouped
    // child get the policy without making Onyx merge large contact lists for every expense.
    const buildSnapshotData = (targetHash: number): NullishDeep<SearchResultDataType> => {
        const snapshotData: NullishDeep<SearchResultDataType> = {...baseSnapshotData};
        if (policy) {
            const key = `${targetHash}:${policy.id}`;
            if (!writtenSnapshotPolicyKeys?.has(key)) {
                snapshotData[`${ONYXKEYS.COLLECTION.POLICY}${policy.id}`] = policy;
                writtenSnapshotPolicyKeys?.add(key);
            }
        }
        return snapshotData;
    };

    const writeForQuery = (queryJSON: Readonly<SearchQueryJSON>, existingSnapshot: OnyxEntry<OnyxTypes.SearchResults>) => {
        if (writtenHashes.has(queryJSON.hash)) {
            return;
        }
        if (!shouldOptimisticallyUpdateSearch(queryJSON, iouReport, isInvoice, fromAccountID, transaction)) {
            return;
        }

        const snapshotData = buildSnapshotData(queryJSON.hash);

        const transactionKey = `${ONYXKEYS.COLLECTION.TRANSACTION}${transaction.transactionID}` as const;
        const alreadyInSnapshot = !!existingSnapshot?.data?.[transactionKey];
        if (queryJSON.groupBy === CONST.SEARCH.GROUP_BY.FROM && !alreadyInSnapshot) {
            const groupKey = `${CONST.SEARCH.GROUP_PREFIX}${fromAccountID}` as const;
            const existingGroup = existingSnapshot?.data?.[groupKey];

            // The group total is in the group's currency, so we can't add an amount in a different currency to it
            const transactionCurrency = getCurrency(transaction);
            const isSameCurrencyAsGroup = !existingGroup?.currency || transactionCurrency === existingGroup.currency;
            snapshotData[groupKey] = {
                accountID: fromAccountID,
                count: (existingGroup?.count ?? 0) + 1,
                total: (existingGroup?.total ?? 0) + (isSameCurrencyAsGroup ? getTransactionDisplayAmount(transaction, iouReport, policy) : 0),
                currency: existingGroup?.currency ?? transactionCurrency,
            };
        }

        optimisticData.push({
            onyxMethod: Onyx.METHOD.MERGE,
            key: `${ONYXKEYS.COLLECTION.SNAPSHOT}${queryJSON.hash}` as const,
            value: {
                search: {
                    // `hash` is what makes an optimistically-created snapshot renderable. The Search page gates
                    // rendering on `isSearchDataLoaded`, which requires `snapshot.search.hash === queryJSON.hash`.
                    // When the page was visited before, `search()` already stamped this hash on the snapshot, so a
                    // partial MERGE renders; on a never-visited page the snapshot is created by this MERGE, so it
                    // must carry the hash itself or `isSearchDataLoaded` stays false and the page shows "Nothing to show".
                    hash: queryJSON.hash,
                    type: queryJSON.type,
                    hasResults: true,
                    isLoading: false,
                },
                data: snapshotData,
            },
        });
        writtenHashes.add(queryJSON.hash);

        if (isOptimisticToAccountData) {
            // The optimistic personal detail is cleared from PERSONAL_DETAILS_LIST on API success, but the snapshot's report still references
            // that optimistic accountID via report.managerID. Re-merging the personal detail into the snapshot in successData prevents the
            // "To" column from briefly going blank before Search API delivers the real data.
            // See https://github.com/Expensify/App/issues/61310 for more information.
            successData.push({
                onyxMethod: Onyx.METHOD.MERGE,
                key: `${ONYXKEYS.COLLECTION.SNAPSHOT}${queryJSON.hash}` as const,
                value: {
                    data: {
                        [ONYXKEYS.PERSONAL_DETAILS_LIST]: {
                            [toAccountID]: {
                                accountID: toAccountID,
                                displayName: participant?.displayName,
                                login: participant?.login,
                            },
                        },
                    },
                },
            });
        }

        // For a group-by:from view, also pre-populate the per-member transactions snapshot
        // so that opening the group row immediately shows the new transaction.
        if (queryJSON.groupBy === CONST.SEARCH.GROUP_BY.FROM) {
            const newFlatFilters = queryJSON.flatFilters.filter((filter) => filter.key !== CONST.SEARCH.SYNTAX_FILTER_KEYS.FROM);
            newFlatFilters.push({
                key: CONST.SEARCH.SYNTAX_FILTER_KEYS.FROM,
                filters: [
                    {
                        operator: CONST.SEARCH.SYNTAX_OPERATORS.EQUAL_TO,
                        value: fromAccountID,
                    },
                ],
            });

            const groupTransactionsQueryJSON = buildSearchQueryJSON(
                buildSearchQueryString({
                    ...queryJSON,
                    groupBy: undefined,
                    // Must match buildSpecificGroupQuery, which drops `limit` so it only bounds the group count.
                    // `limit` is part of the query hash, so keeping it here would write the snapshot under a hash the group row never reads.
                    limit: undefined,
                    flatFilters: newFlatFilters,
                }),
            );

            if (groupTransactionsQueryJSON?.hash && !writtenHashes.has(groupTransactionsQueryJSON.hash)) {
                optimisticData.push({
                    onyxMethod: Onyx.METHOD.MERGE,
                    key: `${ONYXKEYS.COLLECTION.SNAPSHOT}${groupTransactionsQueryJSON.hash}` as const,
                    value: {
                        search: {
                            // See the note above: the per-member snapshot must carry its own hash to be renderable when created optimistically.
                            hash: groupTransactionsQueryJSON.hash,
                            type: groupTransactionsQueryJSON.type,
                            offset: 0,
                            hasMoreResults: false,
                            hasResults: true,
                            isLoading: false,
                        },
                        data: buildSnapshotData(groupTransactionsQueryJSON.hash),
                    },
                });
                writtenHashes.add(groupTransactionsQueryJSON.hash);
            }
        }
    };

    for (const queryJSON of getSearchQueriesToUpdate([buildCannedSearchQuery(), buildCannedSearchQuery({type: CONST.SEARCH.DATA_TYPES.EXPENSE_REPORT})])) {
        writeForQuery(queryJSON, allSnapshots[`${ONYXKEYS.COLLECTION.SNAPSHOT}${queryJSON.hash}`]);
    }

    if (optimisticData.length === 0) {
        return;
    }

    return {
        optimisticData: [...optimisticData, buildSnapshotAccessUpdate([...writtenHashes])],
        successData,
    };
}

/** The server picks the workspace and approver of a new bill, so whether it matches any filter other than its status is unknown until the server responds. */
function isNewBillInSearch(queryJSON: Readonly<SearchQueryJSON>, bill: OnyxTypes.Report): boolean {
    return (
        queryJSON.type === CONST.SEARCH.DATA_TYPES.BILL &&
        isEligibleForStatus(queryJSON, bill) &&
        queryJSON.flatFilters.every((filter) => filter.key === CONST.SEARCH.SYNTAX_FILTER_KEYS.STATUS || FOOTER_FILTER_KEYS.has(filter.key))
    );
}

/**
 * Adds a new bill to the Bills searches it belongs to, because a snapshot ignores updates to a report it doesn't have yet.
 * A bill has no expense until the server creates it, so getSearchOnyxUpdate can't add it.
 */
function getBillSearchOnyxUpdate(bill: OnyxTypes.Report, personalDetails: OnyxTypes.PersonalDetailsList) {
    const reportKey = `${ONYXKEYS.COLLECTION.REPORT}${bill.reportID}` as const;
    const data: NullishDeep<SearchResultDataType> = {};
    data[ONYXKEYS.PERSONAL_DETAILS_LIST] = personalDetails;
    data[reportKey] = bill;

    const optimisticData: Array<OnyxUpdate<typeof ONYXKEYS.COLLECTION.SNAPSHOT | typeof ONYXKEYS.SEARCH_SNAPSHOT_ACCESS>> = [];
    const failureData: Array<OnyxUpdate<typeof ONYXKEYS.COLLECTION.SNAPSHOT>> = [];
    const billQueries = getSearchQueriesToUpdate([buildCannedSearchQuery({type: CONST.SEARCH.DATA_TYPES.BILL})]).filter((queryJSON) => isNewBillInSearch(queryJSON, bill));
    for (const {hash, type} of billQueries) {
        const key = `${ONYXKEYS.COLLECTION.SNAPSHOT}${hash}` as const;
        // A Bills page that was never opened has no snapshot yet, and Search only shows one that carries its own hash and type.
        optimisticData.push({onyxMethod: Onyx.METHOD.MERGE, key, value: {search: {hash, type}, data}});
        failureData.push({onyxMethod: Onyx.METHOD.MERGE, key, value: {data: {[reportKey]: null}}});
    }
    optimisticData.push(buildSnapshotAccessUpdate(billQueries.map(({hash}) => hash)));

    return {optimisticData, failureData};
}

/**
 * Marks whole group rows as pending delete in a grouped search snapshot.
 *
 * A group row's own snapshot entry is the only thing that outlives its child transactions: the children are
 * cleared from their per-group sub-snapshot as soon as the delete succeeds, while the group entry survives until
 * the next Search response drops it. Flagging the entry is what keeps the row out of the list across that gap.
 *
 * The flag needs no successData: the Search response replaces the whole snapshot, so it clears itself.
 */
function getGroupPendingDeleteOnyxUpdate(hash: number | undefined, groupKeys: SearchGroupKey[]): OnyxData<typeof ONYXKEYS.COLLECTION.SNAPSHOT> | undefined {
    if (hash === undefined || groupKeys.length === 0) {
        return;
    }

    const buildGroupData = (pendingAction: OnyxCommon.PendingAction | null): NullishDeep<SearchResultDataType> => {
        const groupData: NullishDeep<SearchResultDataType> = {};
        for (const groupKey of groupKeys) {
            groupData[groupKey] = {pendingAction};
        }
        return groupData;
    };

    return {
        optimisticData: [
            {
                onyxMethod: Onyx.METHOD.MERGE,
                key: `${ONYXKEYS.COLLECTION.SNAPSHOT}${hash}` as const,
                value: {data: buildGroupData(CONST.RED_BRICK_ROAD_PENDING_ACTION.DELETE)},
            },
        ],
        failureData: [
            {
                onyxMethod: Onyx.METHOD.MERGE,
                key: `${ONYXKEYS.COLLECTION.SNAPSHOT}${hash}` as const,
                value: {data: buildGroupData(null)},
            },
        ],
    };
}

export {getBillSearchOnyxUpdate, getGroupPendingDeleteOnyxUpdate, getSearchOnyxUpdate, shouldOptimisticallyUpdateSearch};
