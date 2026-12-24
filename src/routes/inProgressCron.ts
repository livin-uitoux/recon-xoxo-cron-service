import { Router } from 'express';
import validate from '../middlewares/validation.middleware';
import { validateInprogressCron, validateCamsSettlementSync, validateMissedRecordSync } from '../validations/cron.validation';
import inProgressCronDirect from '../controllers/cron/inProgressCron/inProgressCronDirect'
import inProgressCronNonDirect from '../controllers/cron/inProgressCron/inProgressCronNonDirect'
import camsSettlementSync from '../controllers/cron/camsSettlementSync/camsSettlementSync'

const router = Router();

router.post('/inProgressCronDirect',validate(validateInprogressCron),inProgressCronDirect.InprogressToCaptured)
router.post('/inProgressCronNonDirect',validate(validateInprogressCron),inProgressCronNonDirect.InprogressToCaptured)
// Weekly (and date range): copy the settlement fields from the recon report to the CAMS month tables
router.post('/camsSettlementSync',validate(validateCamsSettlementSync),camsSettlementSync.trigger)
// Fill CAMS rows whose settlement columns are all NULL
router.post('/missedRecordSync',validate(validateMissedRecordSync),camsSettlementSync.missedRecordSync)

export default router;
