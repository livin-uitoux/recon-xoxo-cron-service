import Joi from "joi";

export const validateTriggerFetchTransactions = Joi.object().keys({
  // TODO: Developer to implement validation schema
  // Example: cronId: Joi.number().optional(),
});

export const validateTriggerCreateDayToDayTask = Joi.object().keys({
  // TODO: Developer to implement validation schema
});

export const validateEnableDisableCron = Joi.object().keys({
  cronId: Joi.number().required(),
  // TODO: Add more fields if needed
});

export const validateGetCronLogs = Joi.object().keys({
  limit: Joi.number().optional().default(50),
  offset: Joi.number().optional().default(0),
  // TODO: Add more fields if needed
});

export const validateGetCronLogById = Joi.object().keys({
  jobId: Joi.string().required(),
  // TODO: Add more fields if needed
});

export const validateInprogressCron = Joi.object().keys({
  cronId: Joi.number().allow(null).optional()
})