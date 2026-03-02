
import { promises as fs } from "fs";
import path from "path";
const multer = require("multer");

const MAX_FILE_SIZE = Number(process.env.MAX_FILE_SIZE) * 1024 * 1024;
const storage = multer.diskStorage({
  destination: async (req: any, file: any, cb: any) => {
    await fs.mkdir(`${process.env.LOCAL_FILE_NAME}`, { recursive: true });

    cb(null, `${process.env.LOCAL_FILE_NAME}`); // Specify your upload folder here
  },
  filename: async (req: any, file: any, cb: any) => {
    console.log("connect");
    
    const fileName = Date.now() + "-" + file.originalname;
    file.fileName = fileName;
    if (!req.file) req.file = [file];
    else req.file.push(file);
    cb(null, fileName); // Generate unique filename
  },
});

const fileFilter = (req: any, file: any, cb: any) => {  
  // Define allowed MIME types
  const allowedTypes = process.env.FILE_TYPE?.split(",") || "";
  if (allowedTypes.includes(file.mimetype)) {
    // Accept the file
    cb(null, true);
  } else {
    // Reject the file
    cb(new Error(`Can't upload this file type ${file.mimetype}`), false);
  }
};

// Set up the multer upload middleware with file size limit and handling multiple files
const upload = multer({
  storage: storage,
  fileFilter,
  limits: { fileSize: MAX_FILE_SIZE },
}).array("file");

class AuthMiddleware {
  constructor() {}
  // public async validateAuth(req: any, res: any, next: any) {
  //   try {
  //     // Authentication check
  //     if (isEmpty(req?.headers?.appid) || isEmpty(req?.headers?.apikey)) {
  //       return res
  //         .status(401)
  //         .json({ success: false, message: "Unauthorized" });
  //     }

  //     const appId = config?.auth?.appId;
  //     const apiKey = config?.auth?.apiKey;

  //     if (appId !== req?.headers?.appid || apiKey !== req?.headers?.apikey) {
  //       return res
  //         .status(401)
  //         .json({ success: false, message: "Unauthorized" });
  //     }

  //     const payload = req.body;
  //     const validatorRules = {
  //       provider: `required|in:${config?.platforms?.join(",")}`,
  //     };
    
      
  //     const v = new Validator(payload, validatorRules);
  //     const matched = await v.check();
    
  //     next();
  //   } catch (err: any) {
  //     console.log(err);
  //     return res
  //       .status(500)
  //       .json({ success: false, message: err.message || err });
  //   }
  // }

  // Middleware to handle file uploads
  public handleFileUpload(req: any, res: any, next: any) {
    upload(req, res, async (err: any) => {
      if (err) {
        if (err.code === "LIMIT_FILE_SIZE") {
          // Custom error message for file size limit
          return res
            .status(400)
            .json({
              message: `One or more files exceed the ${process.env.MAX_FILE_SIZE}MB size limit.`,
            });
        }
        console.log(err.message);

        return res.status(500).json({ message: err.message });
      }
      // If base64 file is provided in form-data
      else if (req.body.base64File) {
        const fileName = Date.now();
        const base64Data = req.body.base64File;
        const buffer:any = Buffer.from(base64Data, "base64");
        const savedFilePath = path.join(
          `${process.env.LOCAL_FILE_NAME}`,
          String(fileName)
        );
        await fs.writeFile(savedFilePath, buffer);
        req.file = [
          {
            buffer,
            originalname: req.body.fileName || "",
            fileName,
            mimetype: "application/octet-stream",
          },
        ];
        return next();
      }
      next();
    });
  }
}

let authMiddleware = new AuthMiddleware();
export default authMiddleware;
