import { Router } from 'express';
import validate from '../middlewares/validation.middleware';
import { validateInprogressCron } from '../validations/cron.validation';
import inProgressCronDirect from '../controllers/cron/inProgressCron/inProgressCronDirect'
import inProgressCronNonDirect from '../controllers/cron/inProgressCron/inProgressCronNonDirect'
 
const router = Router();
 
router.post('/inProgressCronDirect',validate(validateInprogressCron),inProgressCronDirect.InprogressToCaptured)
router.post('/inProgressCronNonDirect',validate(validateInprogressCron),inProgressCronNonDirect.InprogressToCaptured)
 
export default router;
