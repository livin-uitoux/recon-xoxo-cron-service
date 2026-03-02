import Joi from "joi";

// Onboarding Approval Validations
export const validateconfigurationApprovalListById = Joi.object().keys({
    id: Joi.number().required()
});