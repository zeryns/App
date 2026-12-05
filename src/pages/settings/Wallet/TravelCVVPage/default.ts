import type {TravelCVVActionsContextType, TravelCVVStateContextType} from './types';

const defaultTravelCVVStateContextValue: TravelCVVStateContextType = {
    cvv: null,
    isLoading: false,
    validateError: {},
    hasClosedVerifyAccount: false,
};

const defaultTravelCVVActionsContextValue: TravelCVVActionsContextType = {
    setCvv: () => {},
    setIsLoading: () => {},
    setValidateError: () => {},
    setHasClosedVerifyAccount: () => {},
};

export {defaultTravelCVVStateContextValue, defaultTravelCVVActionsContextValue};
