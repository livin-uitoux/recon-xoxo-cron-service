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

// All fields optional: the Azure timer can POST an empty body.
export const validateCamsSettlementSync = Joi.object().keys({
  cronId: Joi.number().allow(null).optional(),
  force: Joi.boolean().optional(),        // open a WEEKLY run now instead of waiting for Sunday (UAT / manual run)
  dryRun: Joi.boolean().optional(),       // compare only, write nothing
  backfill: Joi.boolean().optional(),     // open a new BACKFILL (last 12 months) even though one was done before
  windowDays: Joi.number().integer().min(1).max(60).optional(), // window of a NEW run, e.g. 2 for the first live week
  maxBatches: Joi.number().integer().min(1).optional(), // optional: stop after this many batches; omitted = run to the end
  from_created_date: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).optional(), // customised run, both days included
  to_created_date: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).optional()
}).and('from_created_date', 'to_created_date')

export const validateMissedRecordSync = Joi.object().keys({
  cronId: Joi.number().allow(null).optional(),
  force: Joi.boolean().optional(),   // start a run by hand, without waiting for the weekly run
  dryRun: Joi.boolean().optional(),
  maxBatches: Joi.number().integer().min(1).optional()
})