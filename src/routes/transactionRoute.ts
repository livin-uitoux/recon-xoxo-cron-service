import { Router } from 'express'; // Initialize Express Router
import fetchAllCamsPayTransactions from '../controllers/cron/fetchAllCamsPayTransactions/fetchAllCamsPayTransactions'
import inProgressToCaptured from '../controllers/cron/inProgressCron/inProgressToCaptured'
const router = Router(); // Initialize the router

// Cron-related APIs only
router.post('/fetchAllCamsPayTransactions', fetchAllCamsPayTransactions.callingFetch)
router.post('/InProgressToCaptured', inProgressToCaptured.InprogressToCaptured) // cron job to move inprogress to captured in camspay

export default router; // Export the router module
