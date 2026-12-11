import FormProvider from '@components/Form/FormProvider';
import InputWrapper from '@components/Form/InputWrapper';
import type {FormOnyxValues} from '@components/Form/types';
import HeaderWithBackButtonAndTitle from '@components/Header/composed/HeaderWithBackButtonAndTitle';
import ScreenWrapper from '@components/ScreenWrapper';
import TextInput from '@components/TextInput';

import useAutoFocusInput from '@hooks/useAutoFocusInput';
import useDiscardChangesConfirmation from '@hooks/useDiscardChangesConfirmation';
import useLocalize from '@hooks/useLocalize';
import useOnyx from '@hooks/useOnyx';
import usePolicyFeatureWriteAccess from '@hooks/usePolicyFeatureWriteAccess';
import useThemeStyles from '@hooks/useThemeStyles';

import Navigation from '@libs/Navigation/Navigation';
import type {PolicyFeature} from '@libs/PolicyUtils';
import {validateReportFieldListValueName} from '@libs/WorkspaceReportFieldUtils';

import AccessOrNotFoundWrapper from '@pages/workspace/AccessOrNotFoundWrapper';

import {renameReportFieldsListValue} from '@userActions/Policy/ReportField';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import type {Route} from '@src/ROUTES';
import INPUT_IDS from '@src/types/form/WorkspaceReportFieldForm';
import type {Policy} from '@src/types/onyx';

import type {OnyxEntry} from 'react-native-onyx';
import type {ValueOf} from 'type-fest';

import React, {useState} from 'react';
import {Keyboard} from 'react-native';

import useNewFieldDiscardConfirmation, {clearDraftAfterRHPCloses} from './useNewFieldDiscardConfirmation';

type FieldsEditValuePageProps = {
    policy: OnyxEntry<Policy>;
    policyID: string;
    valueIndex: number;
    featureName: ValueOf<typeof CONST.POLICY.MORE_FEATURES>;
    policyFeature: PolicyFeature;

    /** The value's settings page. Back and Save go there even when a refresh opened this page with nothing under it */
    backPath: Route;
    testID: string;
};

function FieldsEditValuePage({policy, policyID, valueIndex, featureName, policyFeature, backPath, testID}: FieldsEditValuePageProps) {
    const styles = useThemeStyles();
    const {translate} = useLocalize();
    const {inputCallbackRef} = useAutoFocusInput();
    const [formDraft] = useOnyx(ONYXKEYS.FORMS.WORKSPACE_REPORT_FIELDS_FORM_DRAFT);
    const {canWrite} = usePolicyFeatureWriteAccess(policy, policyFeature);

    const currentValueName = formDraft?.listValues?.[valueIndex] ?? '';
    const [typedValueName, setTypedValueName] = useState<string>();
    const hasTypedChanges = typedValueName !== undefined && typedValueName.trim() !== currentValueName;

    const {suppressDiscardPrompt} = useDiscardChangesConfirmation({
        getHasUnsavedChanges: () => hasTypedChanges,
        shouldCloseRHPOnDiscard: true,
        // Edit value is only reached while a field is being created
        onConfirm: clearDraftAfterRHPCloses,
    });
    // A refresh opens Edit value without the rest of the new field's steps under it, and then this page has to guard the new field itself
    useNewFieldDiscardConfirmation(true, hasTypedChanges);

    const validate = (values: FormOnyxValues<typeof ONYXKEYS.FORMS.WORKSPACE_REPORT_FIELDS_FORM>) =>
        validateReportFieldListValueName(values[INPUT_IDS.NEW_VALUE_NAME].trim(), currentValueName, formDraft?.[INPUT_IDS.LIST_VALUES] ?? [], INPUT_IDS.NEW_VALUE_NAME, translate);

    const editValue = (values: FormOnyxValues<typeof ONYXKEYS.FORMS.WORKSPACE_REPORT_FIELDS_FORM>) => {
        const valueName = values[INPUT_IDS.NEW_VALUE_NAME]?.trim();
        if (currentValueName !== valueName) {
            renameReportFieldsListValue({
                valueIndex,
                newValueName: valueName,
                listValues: formDraft?.[INPUT_IDS.LIST_VALUES] ?? [],
            });
        }
        Keyboard.dismiss();
        suppressDiscardPrompt();
        Navigation.goBack(backPath);
    };

    return (
        <AccessOrNotFoundWrapper
            accessVariants={[CONST.POLICY.ACCESS_VARIANTS.ADMIN, CONST.POLICY.ACCESS_VARIANTS.PAID]}
            policyID={policyID}
            featureName={featureName}
            policyFeature={policyFeature}
        >
            <ScreenWrapper
                enableEdgeToEdgeBottomSafeAreaPadding
                style={styles.defaultModalContainer}
                testID={testID}
                shouldEnableMaxHeight
            >
                <HeaderWithBackButtonAndTitle
                    title={translate('workspace.reportFields.editValue')}
                    onBackButtonPress={() => Navigation.goBack(backPath)}
                />
                <FormProvider
                    formID={ONYXKEYS.FORMS.WORKSPACE_REPORT_FIELDS_FORM}
                    onSubmit={editValue}
                    submitButtonText={translate('common.save')}
                    validate={validate}
                    style={[styles.mh5, styles.flex1]}
                    enabledWhenOffline
                    isSubmitButtonVisible={canWrite}
                    shouldHideFixErrorsAlert
                    addBottomSafeAreaPadding
                >
                    <InputWrapper
                        InputComponent={TextInput}
                        defaultValue={currentValueName}
                        label={translate('common.value')}
                        accessibilityLabel={translate('common.value')}
                        inputID={INPUT_IDS.NEW_VALUE_NAME}
                        onValueChange={(value) => setTypedValueName(typeof value === 'string' ? value : '')}
                        role={CONST.ROLE.PRESENTATION}
                        ref={inputCallbackRef}
                        disabled={!canWrite}
                    />
                </FormProvider>
            </ScreenWrapper>
        </AccessOrNotFoundWrapper>
    );
}

export default FieldsEditValuePage;
