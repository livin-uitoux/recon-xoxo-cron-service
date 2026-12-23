import { Router } from 'express';
import validate from '../middlewares/validation.middleware';
import { validateInprogressCron, validateCamsSettlementSync } from '../validations/cron.validation';
import inProgressCronDirect from '../controllers/cron/inProgressCron/inProgressCronDirect'
import inProgressCronNonDirect from '../controllers/cron/inProgressCron/inProgressCronNonDirect'
import camsSettlementSync from '../controllers/cron/camsSettlementSync/camsSettlementSync'

const router = Router();

router.post('/inProgressCronDirect',validate(validateInprogressCron),inProgressCronDirect.InprogressToCaptured)
router.post('/inProgressCronNonDirect',validate(validateInprogressCron),inProgressCronNonDirect.InprogressToCaptured)
// Weekly: copy the 7 settlement fields from the recon report to the CAMS month tables
router.post('/camsSettlementSync',validate(validateCamsSettlementSync),camsSettlementSync.trigger)

export default router;
