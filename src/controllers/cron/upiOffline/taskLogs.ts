import TaskLogs from "../../../database/models/taskLog";

class TaskLogsFunction {
  constructor() {}
  saveTaskLogStart =  async (
    acquirerName: string,
    productName: string,
    reconId?: string // Optional, can be added later
  ) => {
    try {
      const log :any = await TaskLogs.create({
        acquirerName,
        productName,
        reconId: reconId || null, // Store if provided, else keep it NULL
        status: "IN_PROGRESS",
      });
  
      return log.id; // Return the log ID
    } catch (error) {
      console.error("Error saving task log:", error);
      throw new Error("Failed to save task log.");
    }
}

saveTaskLogEnd = async (
    taskLogId: any,
    reconId: any, // Now reconId is required
    initialTotalCount: any,
    fullyVerifiedCount: any,
    status: "SUCCESS" | "FAILED",
    merchantCount? : any, // New field updated
    errorMessage?: string,

  ) => {
    try {
      const log :any = await TaskLogs.findByPk(taskLogId);
      if (!log) throw new Error(`Task log with ID ${taskLogId} not found.`);
  
      const endTime = new Date();
      const executionTime = (endTime.getTime() - log.startTime.getTime()) / 1000; // Convert to seconds
  
      await log.update({
        reconId, // Now we update the reconId here
        endTime,
        executionTime,
        initialTotalCount,
        fullyVerifiedCount,
        status,
        merchantCount,
        errorMessage: errorMessage || null,
      });
  
      console.log(`Task log ${taskLogId} updated: ${status}`);
    } catch (error) {
      console.error("Error updating task log:", error);
    }

  }



}

const taskLogs = new TaskLogsFunction();
export default taskLogs ;
