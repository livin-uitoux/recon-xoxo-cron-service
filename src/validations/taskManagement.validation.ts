import Joi from "joi";

// Cron Privilege List
export const validateGetCronPrivilegeList = Joi.object().keys({
    searchKey: Joi.string().optional().allow(null, ""),
    limit: Joi.number().integer().min(0).required(),
    offset: Joi.number().integer().min(0).required(),
});

// Trigger Cron Privilege
export const validateTriggerCronPrivilege = Joi.object().keys({
    cronPrivilegeId: Joi.number().required(),
    userId: Joi.number().required(),
});

// Change Cron Privilege Status
export const validateChangeCronPrivilegeStatus = Joi.object().keys({
    cronPrivilegeId: Joi.number().required(),
    status: Joi.boolean().required(),
    authUserId: Joi.number().required(),
});

// Save Cron Privilege
export const validateSaveCronPrivilege = Joi.object().keys({
    cronPrivilegeId: Joi.number().allow(null),
    cronJobName: Joi.string().min(3).max(255).required(),
    endPoint: Joi.string().min(3).max(255).required(),
    triggerMethod: Joi.string().min(3).max(10).required(),
    description: Joi.string().allow(null),
    keyColumns: Joi.string().allow(null),
    isActive: Joi.boolean().required(),
    authUserId: Joi.number().required(),
});

// Delete Cron Privilege
export const validateDeleteCronPrivilege = Joi.object().keys({
    cronPrivilegeId: Joi.number().required(),
    authUserId: Joi.number().required(),
});