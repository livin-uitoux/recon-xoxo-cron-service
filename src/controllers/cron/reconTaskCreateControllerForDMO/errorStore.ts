import ErrorLog from "../../../database/models/errorLogs"; // Adjust the path as needed
import {sequelize} from '../../../database/database'
class ErrorLogs {
  constructor() {}

  storeError = async (data: any) => {    
    const errorMessage = data?.message ?? "";
    const bankName = data?.bankName ?? "";
    const productName = data?.productName ?? ""; // ✅ Fixed casing
    const merchantName = data?.merchantName ?? "";
    const merchantCode = data?.merchantCode ?? "";
    const subBillerName = data?.subBillerName ?? "";
    const subBillerCode = data?.subBillerCode ?? "";
    const userId = data?.userId ? Number(data.userId) : null; // ✅ Convert empty values to null

    try {
      // console.log(errorMessage,"errorMessage");
      
      await ErrorLog.create({
        errorMessage,
        bankName,
        productName,
        merchantName,
        merchantCode,
        subBillerName,
        subBillerCode,
        userId,
      })
    } catch (err) {
      console.error("Error logging failed:", err);
    }
  };


  deleteAllErrorLogs = async () => {
    try {
      
      // await sequelize.query('TRUNCATE TABLE "xoxoschema"."reconErrorLogs" "createdAt" ');
      await sequelize.query(`
        DELETE FROM "xoxoschema"."reconErrorLogs"
        WHERE "createdAt" < NOW() - INTERVAL '2 day'
      `);
      
    } catch (error) {
      console.log("deleteAllErrorLogs : ",error);
      
      throw error
    }
  }
}

const errorLogs = new ErrorLogs();

export default errorLogs;
