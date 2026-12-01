import ActivityIndicator from '@components/ActivityIndicator';
import FullPageOfflineBlockingView from '@components/BlockingViews/FullPageOfflineBlockingView';

import useCurrentUserPersonalDetails from '@hooks/useCurrentUserPersonalDetails';
import useDefaultExpensePolicy from '@hooks/useDefaultExpensePolicy';
import useNetwork from '@hooks/useNetwork';
import useOnyx from '@hooks/useOnyx';
import usePersonalPolicy from '@hooks/usePersonalPolicy';
import useThemeStyles from '@hooks/useThemeStyles';

import {fetchPerDiemRates} from '@libs/actions/Policy/PerDiem';
import {getInitialPerDiemTargetReport} from '@libs/IOUUtils';
import createDynamicRoute from '@libs/Navigation/helpers/dynamicRoutesUtils/createDynamicRoute';
import Navigation from '@libs/Navigation/Navigation';
import {getActivePoliciesWithExpenseChatAndPerDiemEnabled, getPerDiemCustomUnit} from '@libs/PolicyUtils';
import {findSelfDMReportID, getPolicyExpenseChat} from '@libs/ReportUtils';

import {setCustomUnitID, setMoneyRequestCategory, setMoneyRequestParticipants, setMoneyRequestParticipantsFromReport} from '@userActions/IOU/MoneyRequest';
import {setTransactionReport} from '@userActions/Transaction';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import ROUTES, {DYNAMIC_ROUTES} from '@src/ROUTES';
import type SCREENS from '@src/SCREENS';
import type {Policy, Report} from '@src/types/onyx';

import type {ForwardedRef} from 'react';
import type {OnyxEntry} from 'react-native-onyx';

import {useFocusEffect} from '@react-navigation/native';
import React, {useEffect, useImperativeHandle, useRef, useState} from 'react';
import {View} from 'react-native';
import Onyx from 'react-native-onyx';

import type {WithFullTransactionOrNotFoundProps} from './withFullTransactionOrNotFound';

import BaseRequestStepWorkspace from './BaseRequestStepWorkspace';
import withFullTransactionOrNotFound from './withFullTransactionOrNotFound';

type IOURequestStepPerDiemWorkspaceRef = {
    /** Drops a workspace pick that is still waiting for its per diem rates. Returns false when nothing was waiting. */
    cancelPendingSelection: () => boolean;
};

type IOURequestStepPerDiemWorkspaceProps = WithFullTransactionOrNotFoundProps<typeof SCREENS.MONEY_REQUEST.CREATE> & {
    ref?: ForwardedRef<IOURequestStepPerDiemWorkspaceRef>;
};

function IOURequestStepPerDiemWorkspace({route, navigation, transaction, ref}: IOURequestStepPerDiemWorkspaceProps) {
    const styles = useThemeStyles();
    const {
        params: {action, iouType, transactionID},
    } = route;
    const {accountID} = useCurrentUserPersonalDetails();
    const [selfDMReport] = useOnyx(`${ONYXKEYS.COLLECTION.REPORT}${findSelfDMReportID()}`);
    const defaultExpensePolicy = useDefaultExpensePolicy();
    const personalPolicy = usePersonalPolicy();
    const [pendingPolicyID, setPendingPolicyID] = useState<string>();
    const [pendingPolicy] = useOnyx(`${ONYXKEYS.COLLECTION.POLICY}${pendingPolicyID}`);
    const {isOffline} = useNetwork({
        onReconnect: () => {
            if (!pendingPolicyID || getPerDiemCustomUnit(pendingPolicy)?.rates) {
                return;
            }
            fetchPerDiemRates(pendingPolicyID);
        },
    });
    // Workspace chat read on selection, reused when the pending policy's per diem rates arrive
    const pendingPolicyExpenseChat = useRef<OnyxEntry<Report>>(undefined);

    useImperativeHandle(ref, () => ({
        cancelPendingSelection: () => {
            if (!pendingPolicyID) {
                return false;
            }
            setPendingPolicyID(undefined);
            return true;
        },
    }));

    // Tabs stay mounted after a switch, so a pick still waiting here would finish in the background once the rates land,
    // writing per diem data into the other tab's draft and pushing Destination over it. Leaving the tab drops the pick.
    useFocusEffect(() => () => setPendingPolicyID(undefined));

    const applyWorkspace = (policy: OnyxEntry<Policy>, policyExpenseChat: OnyxEntry<Report>) => {
        const {targetReport, targetIouType, transactionReportID} = getInitialPerDiemTargetReport(
            policyExpenseChat,
            selfDMReport,
            iouType,
            defaultExpensePolicy,
            personalPolicy,
            transaction?.isFromGlobalCreate ?? false,
        );

        if (!targetReport) {
            return;
        }

        const perDiemUnit = getPerDiemCustomUnit(policy);
        setCustomUnitID(transactionID, perDiemUnit?.customUnitID ?? CONST.CUSTOM_UNITS.FAKE_P2P_ID, policy?.id);
        // Destination shows only a spinner until the rates are on the device, and as a pushed screen it hides the tab bar,
        // so the pick waits here under the tabs instead
        if (!perDiemUnit?.rates) {
            if (policy?.id) {
                fetchPerDiemRates(policy.id);
            }
            setPendingPolicyID(policy?.id);
            return;
        }
        setPendingPolicyID(undefined);

        setTransactionReport(transactionID, {reportID: transactionReportID}, true);
        if (targetIouType === CONST.IOU.TYPE.TRACK) {
            setMoneyRequestParticipantsFromReport(transactionID, targetReport, accountID, false);
        } else {
            setMoneyRequestParticipants(transactionID, [
                {
                    selected: true,
                    accountID: 0,
                    isPolicyExpenseChat: true,
                    reportID: targetReport.reportID,
                    policyID: policy?.id,
                },
            ]);
        }
        setMoneyRequestCategory(transactionID, perDiemUnit?.defaultCategory ?? '', undefined);

        Navigation.navigate(
            createDynamicRoute(DYNAMIC_ROUTES.MONEY_REQUEST_STEP_DESTINATION.path, ROUTES.MONEY_REQUEST_CREATE.getRoute(action, targetIouType, transactionID, targetReport.reportID)),
        );
    };

    const selectWorkspace = async (policy: OnyxEntry<Policy>) => {
        // The workspace chat is only needed on selection, so read it once here instead of subscribing to every report
        // eslint-disable-next-line rulesdir/no-onyx-get-snapshot-key -- replaces getPolicyExpenseChat's module-level Onyx.connect fallback, which never read a Search snapshot
        const reports = await Onyx.get(ONYXKEYS.COLLECTION.REPORT);
        const policyExpenseChat = getPolicyExpenseChat(accountID, policy?.id, reports);
        pendingPolicyExpenseChat.current = policyExpenseChat;
        applyWorkspace(policy, policyExpenseChat);
    };

    useEffect(() => {
        if (!pendingPolicyID || !getPerDiemCustomUnit(pendingPolicy)?.rates) {
            return;
        }
        const frame = requestAnimationFrame(() => applyWorkspace(pendingPolicy, pendingPolicyExpenseChat.current));
        return () => cancelAnimationFrame(frame);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pendingPolicy, pendingPolicyID]);

    if (pendingPolicyID) {
        if (isOffline) {
            return <FullPageOfflineBlockingView>{null}</FullPageOfflineBlockingView>;
        }
        return (
            <View style={[styles.flex1, styles.fullScreenLoading]}>
                <ActivityIndicator size={CONST.ACTIVITY_INDICATOR_SIZE.LARGE} />
            </View>
        );
    }

    return (
        <BaseRequestStepWorkspace
            route={route}
            navigation={navigation}
            getPolicies={getActivePoliciesWithExpenseChatAndPerDiemEnabled}
            onSelectWorkspace={(policy) => {
                selectWorkspace(policy);
            }}
        />
    );
}

export default withFullTransactionOrNotFound(IOURequestStepPerDiemWorkspace);
export type {IOURequestStepPerDiemWorkspaceRef};
