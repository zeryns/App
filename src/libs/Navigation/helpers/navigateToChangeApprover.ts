/**
 * Opens the Change approver flow for a money request report. Members who can only reassign the report go straight to the
 * reassign page, everyone else sees the page with all the approver options.
 */
import Navigation from '@libs/Navigation/Navigation';
import {isPolicyAdmin} from '@libs/PolicyUtils';
import {canReassignAsApprover} from '@libs/ReportUtils';

import ROUTES, {DYNAMIC_ROUTES} from '@src/ROUTES';
import type {Policy, Report} from '@src/types/onyx';

import type {OnyxEntry} from 'react-native-onyx';

import createDynamicRoute from './dynamicRoutesUtils/createDynamicRoute';

type NavigateToChangeApproverParams = {
    report: Report;
    policy: OnyxEntry<Policy>;
    currentUserAccountID: number;
    isLoadingSecurityGroup: boolean;
    areStrictPolicyRulesEnabled: boolean;
};

function navigateToChangeApprover({report, policy, currentUserAccountID, isLoadingSecurityGroup, areStrictPolicyRulesEnabled}: NavigateToChangeApproverParams) {
    const canMemberReassignApprover = !isPolicyAdmin(policy) && canReassignAsApprover({report, currentUserAccountID, isLoadingSecurityGroup, areStrictPolicyRulesEnabled});
    if (canMemberReassignApprover) {
        Navigation.navigate(ROUTES.REPORT_CHANGE_APPROVER_REASSIGN_APPROVER.getRoute(report.reportID));
        return;
    }
    Navigation.navigate(createDynamicRoute(DYNAMIC_ROUTES.REPORT_CHANGE_APPROVER.path));
}

export default navigateToChangeApprover;
