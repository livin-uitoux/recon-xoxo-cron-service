import { Router } from "express"; // Initialize Express Router

import createDayToDayTask from "../controllers/cron/createDayToDayTask/createDayToDayTask";
import transactionExceptions from "../controllers/cron/exception/transactionExceptions";

const router = Router(); // Initialize the router

// Cron-related APIs only
router.post('/transactionExceptions', transactionExceptions.transactionExceptions)
router.post('/createDayToDayTask', createDayToDayTask.createDayToDayTask)

export default router; // Export the router module

