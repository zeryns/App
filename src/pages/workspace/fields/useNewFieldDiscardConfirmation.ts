/**
 * Asks before a report or invoice field that is still being created is dropped. The new field only lives in the form draft until
 * Save on the Add field page, so closing the RHP from any step of the flow would lose it without a warning.
 *
 * Add field and each step that a refresh can open on its own call this. Only the first screen of the RHP stack asks: Add field
 * normally, or the step that a refresh opened with nothing under it.
 */
import useDiscardChangesConfirmation from '@hooks/useDiscardChangesConfirmation';
import useOnyx from '@hooks/useOnyx';

import Navigation from '@libs/Navigation/Navigation';
import TransitionTracker from '@libs/Navigation/TransitionTracker';

import {setInitialCreateReportFieldsForm} from '@userActions/Policy/ReportField';

import ONYXKEYS from '@src/ONYXKEYS';
import SCREENS from '@src/SCREENS';
import INPUT_IDS from '@src/types/form/WorkspaceReportFieldForm';

import {useNavigation, useRoute} from '@react-navigation/native';

/** The screens of the Add field flow. A browser back after a refresh on one of them can land on another, and that stays in the flow */
const NEW_FIELD_FLOW_SCREENS = [
    SCREENS.WORKSPACE.REPORT_FIELDS_CREATE,
    SCREENS.WORKSPACE.REPORT_FIELDS_TYPE_SELECTOR,
    SCREENS.WORKSPACE.REPORT_FIELDS_LIST_VALUES,
    SCREENS.WORKSPACE.REPORT_FIELDS_ADD_VALUE,
    SCREENS.WORKSPACE.REPORT_FIELDS_VALUE_SETTINGS,
    SCREENS.WORKSPACE.REPORT_FIELDS_EDIT_VALUE,
    SCREENS.WORKSPACE.DYNAMIC_REPORT_FIELDS_INITIAL_LIST_VALUE,
    SCREENS.WORKSPACE.INVOICE_FIELDS_CREATE,
    SCREENS.WORKSPACE.INVOICE_FIELDS_TYPE_SELECTOR,
    SCREENS.WORKSPACE.INVOICE_FIELDS_LIST_VALUES,
    SCREENS.WORKSPACE.INVOICE_FIELDS_ADD_VALUE,
    SCREENS.WORKSPACE.INVOICE_FIELDS_VALUE_SETTINGS,
    SCREENS.WORKSPACE.INVOICE_FIELDS_EDIT_VALUE,
    SCREENS.WORKSPACE.DYNAMIC_INVOICE_FIELDS_INITIAL_LIST_VALUE,
];

/**
 * Drops the new field once a Discard has closed the RHP, so it doesn't come back when the flow is opened again, such as by browser
 * Forward. Every prompt in the flow calls it. Clearing the draft before the RHP is gone would empty the list while it slides out, and a
 * Discard that keeps the RHP open, such as going back from Add value with a typed value, only drops what that prompt asked about.
 */
function clearDraftAfterRHPCloses() {
    TransitionTracker.runAfterTransitions({
        callback: () => {
            if (Navigation.isTopmostRouteModalScreen()) {
                return;
            }
            setInitialCreateReportFieldsForm();
        },
        waitForUpcomingTransition: 'navigation',
    });
}

/**
 * @param hasPageChanges - Whether the page has changes that its own prompt asks about, such as a typed value on Add value. This prompt stays quiet then, so the user isn't asked twice.
 */
function useNewFieldDiscardConfirmation(isNewField: boolean, hasPageChanges = false) {
    const [formDraft] = useOnyx(ONYXKEYS.FORMS.WORKSPACE_REPORT_FIELDS_FORM_DRAFT);
    const navigation = useNavigation();
    const route = useRoute();

    return useDiscardChangesConfirmation({
        getHasUnsavedChanges: () =>
            isNewField &&
            !hasPageChanges &&
            navigation.getState()?.routes.at(0)?.key === route.key &&
            (!!formDraft?.[INPUT_IDS.NAME] || !!formDraft?.[INPUT_IDS.TYPE] || !!formDraft?.[INPUT_IDS.INITIAL_VALUE] || !!formDraft?.[INPUT_IDS.LIST_VALUES]?.length),
        shouldPromptWhenUnfocused: isNewField,
        flowScreenNames: NEW_FIELD_FLOW_SCREENS,
        onConfirm: clearDraftAfterRHPCloses,
    });
}

export default useNewFieldDiscardConfirmation;
export {clearDraftAfterRHPCloses};
