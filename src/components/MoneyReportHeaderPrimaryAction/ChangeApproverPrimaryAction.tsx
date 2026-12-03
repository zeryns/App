import Button from '@components/Button';

import useCurrentUserPersonalDetails from '@hooks/useCurrentUserPersonalDetails';
import useLocalize from '@hooks/useLocalize';
import useOnyx from '@hooks/useOnyx';
import useStrictPolicyRules from '@hooks/useStrictPolicyRules';

import getNonEmptyStringOnyxID from '@libs/getNonEmptyStringOnyxID';
import navigateToChangeApprover from '@libs/Navigation/helpers/navigateToChangeApprover';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';

import React from 'react';

import type {SimpleActionProps} from './types';

function ChangeApproverPrimaryAction({reportID, isDisabled}: Omit<SimpleActionProps, 'chatReportID'>) {
    const {translate} = useLocalize();
    const {accountID: currentUserAccountID} = useCurrentUserPersonalDetails();
    const {areStrictPolicyRulesEnabled, isLoadingSecurityGroup} = useStrictPolicyRules();
    const [moneyRequestReport] = useOnyx(`${ONYXKEYS.COLLECTION.REPORT}${getNonEmptyStringOnyxID(reportID)}`);
    const [policy] = useOnyx(`${ONYXKEYS.COLLECTION.POLICY}${getNonEmptyStringOnyxID(moneyRequestReport?.policyID)}`);

    return (
        <Button
            sentryLabel={CONST.SENTRY_LABEL.REPORT.MONEY_REPORT_HEADER_PRIMARY_ACTION.CHANGE_APPROVER}
            variant={CONST.BUTTON_VARIANT.SUCCESS}
            isDisabled={isDisabled}
            onPress={() => {
                if (!moneyRequestReport) {
                    return;
                }
                navigateToChangeApprover({report: moneyRequestReport, policy, currentUserAccountID, isLoadingSecurityGroup, areStrictPolicyRulesEnabled});
            }}
        >
            <Button.Text>{translate('iou.changeApprover.title')}</Button.Text>
        </Button>
    );
}

export default ChangeApproverPrimaryAction;
