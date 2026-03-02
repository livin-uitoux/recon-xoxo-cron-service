import {
  BlobServiceClient,
  StorageSharedKeyCredential,
} from "@azure/storage-blob";
import {
  checkIfBlobExists,
} from "../helpers/generalHelper";
import * as xlsx from "xlsx";
import path from "path";
const accountName =
  process.env.AZURE_STORAGE_ACCOUNT_NAME || "YOUR_ACCOUNT_NAME";
const accountKey = process.env.AZURE_STORAGE_ACCOUNT_KEY || "YOUR_ACCOUNT_KEY";
const containerName = process.env.CONTAINER_NAME || "";
import os from "os";
export default class Azure {
  public sharedKeyCredential: any;
  constructor() {
    this.sharedKeyCredential = new StorageSharedKeyCredential(
      accountName,
      accountKey
    );
  }

  // Upload buffer directly to Azure Blob Storage (faster - no disk I/O)
  async uploadBuffer(buffer: Buffer, blobName: string, contentType: string, retryCount: number = 3) {
    let lastError: any = null;

    for (let attempt = 1; attempt <= retryCount; attempt++) {
      try {
        const blobServiceClient = new BlobServiceClient(
          `https://${accountName}.blob.core.windows.net`,
          this.sharedKeyCredential,
          {
            retryOptions: {
              maxTries: 4,
              retryDelayInMs: 300, // Reduced for faster retries
              maxRetryDelayInMs: 3000,
              tryTimeoutInMs: 30000, // 30 second timeout per try
            },
            keepAliveOptions: {
              enable: true,
            }
          }
        );
        const containerClient = blobServiceClient.getContainerClient(containerName);
        await containerClient.createIfNotExists();
        const blockBlobClient = containerClient.getBlockBlobClient(blobName);

        const bufferSizeInMB = buffer.length / (1024 * 1024);
        console.log(`📤 Uploading buffer directly - Size: ${bufferSizeInMB.toFixed(2)} MB`);
        
        // OPTIMIZED: Use uploadData directly - it's faster and handles large buffers efficiently
        // Azure SDK automatically uses parallel chunk uploads for large buffers
        const uploadOptions = {
          blobHTTPHeaders: {
            blobContentType: contentType
          },
          metadata: {
            uploadedAt: new Date().toISOString(),
            fileSize: buffer.length.toString(),
          },
          tier: 'Hot',
          // Let Azure SDK handle chunking automatically for optimal performance
        };
        
        // Upload directly without timeout - let Azure SDK handle it
        await blockBlobClient.uploadData(buffer, uploadOptions);

        const blobUrl = `https://${accountName}.blob.core.windows.net/${containerName}/${blobName}`;
        return {
          status: true,
          message: "Upload successful",
          url: blobUrl,
        };

      } catch (err: any) {
        lastError = err;
        console.error(`❌ Upload attempt ${attempt}/${retryCount} failed:`, err.message);

        if (err.statusCode === 409 || err.statusCode === 404) {
          return { status: false, message: err.message };
        }

        if (attempt < retryCount) {
          const waitTime = Math.min(500 * Math.pow(2, attempt - 1), 3000);
          await new Promise(resolve => setTimeout(resolve, waitTime));
        }
      }
    }

    return {
      status: false,
      message: lastError?.message || "Upload failed after multiple attempts"
    };
  }

  // Upload file to Azure Blob Storage with optimized performance and retry logic
  async uploadFile(filePath: string, blobName: string, contentType: string, retryCount: number = 3) {
    let lastError: any = null;

    for (let attempt = 1; attempt <= retryCount; attempt++) {
      try {
        const fs = require('fs');
        const path = require('path');

        // Skip existence check for faster upload (Azure will overwrite if exists)
        // Uncomment below if you need to prevent overwriting existing files
        // const getCheck = await checkIfBlobExists(
        //   this.sharedKeyCredential,
        //   accountName,
        //   containerName,
        //   blobName
        // );
        // if (getCheck.status) return { status: false, message: getCheck.message };

        // Optimized BlobServiceClient configuration for faster uploads
        const blobServiceClient = new BlobServiceClient(
          `https://${accountName}.blob.core.windows.net`,
          this.sharedKeyCredential,
          {
            retryOptions: {
              maxTries: 4,
              retryDelayInMs: 300, // Reduced from 500ms for faster retries
              maxRetryDelayInMs: 3000, // Reduced from 5000ms
              tryTimeoutInMs: 30000, // Reduced from 60s to 30s for faster failure detection
            },
            // Enable keep-alive for better connection reuse
            keepAliveOptions: {
              enable: true,
            }
          }
        );
        const containerClient = blobServiceClient.getContainerClient(containerName);
        await containerClient.createIfNotExists();

        const blockBlobClient = containerClient.getBlockBlobClient(blobName);

        // Get file size
        const stats = fs.statSync(filePath);
        const fileSizeInMB = stats.size / (1024 * 1024);
        const fileSizeInBytes = stats.size;

        console.log(`📤 Upload attempt ${attempt}/${retryCount} - File size: ${fileSizeInMB.toFixed(2)} MB`);

        // Optimized buffer sizes and concurrency for maximum speed
        let bufferSize: number;
        let maxConcurrency: number;

        if (fileSizeInMB > 200) {
          // Very large files: Use larger buffers and higher concurrency for speed
          bufferSize = 32 * 1024 * 1024; // Increased from 16MB to 32MB for faster uploads
          maxConcurrency = 5; // Increased from 3 to 5 for parallel uploads
        } else if (fileSizeInMB > 100) {
          bufferSize = 16 * 1024 * 1024; // Increased from 10MB to 16MB
          maxConcurrency = 5; // Increased from 4 to 5
        } else if (fileSizeInMB > 50) {
          bufferSize = 8 * 1024 * 1024;
          maxConcurrency = 4; // Increased from 3 to 4
        } else if (fileSizeInMB > 20) {
          bufferSize = 8 * 1024 * 1024; // Increased from 4MB to 8MB for faster uploads
          maxConcurrency = 10; // Increased from 5 to 10 for parallel uploads
        } else {
          bufferSize = 4 * 1024 * 1024; // Increased from 2MB to 4MB
          maxConcurrency = 10; // Increased from 5 to 10
        }

        if (fileSizeInMB > 20) {
          // Optimized stream with larger buffer and no delay
          const readStream = fs.createReadStream(filePath, {
            highWaterMark: bufferSize,
            // Enable autoClose for better resource management
            autoClose: true,
            // Use 'r' mode explicitly for read-only (slightly faster)
            flags: 'r',
          });

          // Track upload progress
          let uploadedBytes = 0;
          const startTime = Date.now();

          // Optimized progress tracking - log less frequently for better performance
          let lastProgressLog = 0;
          readStream.on('data', (chunk: Buffer) => {
            uploadedBytes += chunk.length;
            // Only log every 5% to reduce I/O overhead
            const progress = (uploadedBytes / fileSizeInBytes) * 100;
            if (progress - lastProgressLog >= 5 || uploadedBytes === fileSizeInBytes) {
              const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
              const speed = (uploadedBytes / (1024 * 1024) / (elapsed as any)).toFixed(2);
              console.log(`📊 Upload progress: ${progress.toFixed(2)}% (${(uploadedBytes / (1024 * 1024)).toFixed(2)} MB / ${fileSizeInMB.toFixed(2)} MB) - Speed: ${speed} MB/s`);
              lastProgressLog = progress;
            }
          });

          readStream.on('error', (streamError: any) => {
            console.error('❌ Stream error:', streamError);
            throw streamError;
          });

          // Optimized upload options for maximum performance
          const uploadOptions = {
            blobHTTPHeaders: {
              blobContentType: contentType
            },
            // Files larger than 100MB use staged upload (better for large files)
            maxSingleShotSize: 100 * 1024 * 1024, // Reduced from 256MB to 100MB to force staged upload earlier
            // Metadata for faster retrieval (optional)
            metadata: {
              uploadedAt: new Date().toISOString(),
              fileSize: fileSizeInBytes.toString(),
            },
            // Enable tier optimization (Hot tier for faster access)
            tier: 'Hot', // Hot tier = fastest access, best for frequently accessed files
          };

          const uploadTimeout = Math.min(
            Math.max(10 * 60 * 1000, fileSizeInMB * 1.5 * 60 * 1000),
            3 * 60 * 60 * 1000 // Max 3 hours for very large files (300MB)
          );

          const uploadPromise = blockBlobClient.uploadStream(
            readStream,
            bufferSize,
            maxConcurrency,
            uploadOptions
          );

          // Create timeout promise
          const timeoutPromise = new Promise((_, reject) => {
            setTimeout(() => {
              readStream.destroy(); // Close the stream on timeout
              reject(new Error(`Upload timeout after ${uploadTimeout / 1000 / 60} minutes`));
            }, uploadTimeout);
          });

          // Race between upload and timeout
          await Promise.race([uploadPromise, timeoutPromise]);

          // Ensure stream is properly closed
          readStream.destroy();

        } else {
          const uploadPromise = blockBlobClient.uploadFile(filePath, {
            blobHTTPHeaders: {
              blobContentType: contentType
            },
          });

          const timeoutPromise = new Promise((_, reject) => {
            setTimeout(() => {
              reject(new Error('Upload timeout after 5 minutes'));
            }, 5 * 60 * 1000);
          });

          await Promise.race([uploadPromise, timeoutPromise]);
        }

        const blobUrl = `https://${accountName}.blob.core.windows.net/${containerName}/${blobName}`;
        // console.log(`✅ Upload successful. Blob URL: ${blobUrl}`);

        return {
          status: true,
          message: "Upload successful",
          url: blobUrl,
        };

      } catch (err: any) {
        lastError = err;
        console.error(`❌ Upload attempt ${attempt}/${retryCount} failed:`, err.message);

        if (err.statusCode === 409 || err.statusCode === 404) {
          return { status: false, message: err.message };
        }

        if (attempt < retryCount) {
          const waitTime = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
          console.log(`⏳ Waiting ${waitTime}ms before retry...`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
        }
      }
    }

    console.error("❌ All upload attempts failed");
    return {
      status: false,
      message: lastError?.message || "Upload failed after multiple attempts"
    };
  }
  // Delete blob
  async deleteFile(blobName: string) {
    try {
      const blobServiceClient = new BlobServiceClient(
        `https://${accountName}.blob.core.windows.net`,
        this.sharedKeyCredential
      );

      const containerClient =
        blobServiceClient.getContainerClient(containerName);
      const blockBlobClient = containerClient.getBlockBlobClient(blobName);

      const deleteResponse = await blockBlobClient.deleteIfExists();
      if (deleteResponse.succeeded) {
        console.log(`Blob "${blobName}" deleted successfully.`);
        return { status: true, message: "deleted successfully." };
      } else {
        console.log(`Blob "${blobName}" not found or could not be deleted.`);
        return { status: false, message: "Not found or Could not be deleted." };
      }
    } catch (err: any) {
      console.error("Error deleting blob:", err.message);
      return { status: false, message: err.message };
    }
  }
  async ensureReportFolder(folderName: string) {
    try {
      if (!folderName) {
        throw new Error("folderName is required");
      }

      const trimmedFolder = folderName.replace(/^\/+|\/+$/g, "");
      const blobServiceClient = new BlobServiceClient(
        `https://${accountName}.blob.core.windows.net`,
        this.sharedKeyCredential
      );
      const reportsContainerClient =
        blobServiceClient.getContainerClient("reports");

      await reportsContainerClient.createIfNotExists();

      const placeholderBlobName = `${trimmedFolder}/.keep`;
      const blockBlobClient =
        reportsContainerClient.getBlockBlobClient(placeholderBlobName);

      await blockBlobClient.uploadData(Buffer.alloc(0), {
        blobHTTPHeaders: {
          blobContentType: "text/plain",
        },
      });

      return {
        status: true,
        message: `Folder "${trimmedFolder}" ensured with placeholder blob.`,
      };
    } catch (err: any) {
      console.error("Error ensuring report folder:", err.message);
      return { status: false, message: err.message };
    }
  }
  async deleteReportFolder(folderName: string) {
    try {
      if (!folderName) {
        throw new Error("folderName is required");
      }

      const trimmedFolder = folderName.replace(/^\/+|\/+$/g, "");
      const blobServiceClient = new BlobServiceClient(
        `https://${accountName}.blob.core.windows.net`,
        this.sharedKeyCredential
      );

      const reportsContainerClient =
        blobServiceClient.getContainerClient("reports");

      const prefix = `${trimmedFolder}/`;
      const blobsToDelete: string[] = [];

      for await (const blob of reportsContainerClient.listBlobsFlat({
        prefix,
      })) {
        blobsToDelete.push(blob.name);
      }

      for (const blobName of blobsToDelete) {
        const blobClient = reportsContainerClient.getBlockBlobClient(blobName);
        await blobClient.deleteIfExists();
      }

      const ensureResult = await this.ensureReportFolder(trimmedFolder);
      const baseMessage = blobsToDelete.length
        ? `Deleted ${blobsToDelete.length} blob(s) under folder "${trimmedFolder}".`
        : `No blobs existed under folder "${trimmedFolder}".`;

      if (!ensureResult.status) {
        return {
          status: false,
          message: `${baseMessage} Failed to recreate folder: ${ensureResult.message}`,
        };
      }

      return {
        status: true,
        message: `${baseMessage} Folder recreated successfully.`,
      };
    } catch (err: any) {
      console.error("Error deleting report folder:", err.message);
      return { status: false, message: err.message };
    }
  }
  // Download blob
  async downloadBlobToFile(blobName: string) {
    // Use a valid file path, not a directory
    const desktopPath = path.join(os.homedir(), "Downloads");
    const localFilePath = path.join(desktopPath, "Transaction.xlsx");
    try {
      // Create a BlobServiceClient
      const blobServiceClient = new BlobServiceClient(
        `https://${accountName}.blob.core.windows.net`,
        this.sharedKeyCredential
      );

      // Get the container client
      const containerClient = blobServiceClient.getContainerClient(containerName);

      // Get the blob client
      const blobClient = containerClient.getBlobClient(blobName);
      console.log(blobClient);
      // Download the blob content directly to a file
      await blobClient.downloadToFile(localFilePath);
      console.log(`Blob downloaded successfully and saved to "${localFilePath}"`);
    } catch (error: any) {
      console.error("Error downloading blob:", error);
    }
  }
  // Download blob
  async downloadBlobToFileNew(blobName: string, localFilePath: string) {
    // Use a valid file path, not a directory
    // const localFilePath = path.join(__dirname, `out.xlsx`);
    const getCheck = await checkIfBlobExists(
      this.sharedKeyCredential,
      accountName,
      containerName,
      blobName
    );
    if (!getCheck.status) return { status: false, message: getCheck.message };
    try {
      // Create a BlobServiceClient
      const blobServiceClient = new BlobServiceClient(
        `https://${accountName}.blob.core.windows.net`,
        this.sharedKeyCredential
      );

      console.log(containerName, "containerName", blobName);

      // Get the container client
      const containerClient = blobServiceClient.getContainerClient(containerName);

      // Get the blob client
      const blobClient = containerClient.getBlobClient(blobName);

      // Download the blob content directly to a file
      await blobClient.downloadToFile(localFilePath);
      return { status: true, message: "Download successfully" };
    } catch (error: any) {
      console.error("Error downloading blob:", error.message);
    }
  }
  // Get file from blob
  async getFileFromBlob(blobName: string) {
    // Use a valid file path, not a directory

    const localFilePath = path.join(__dirname, `out.xlsx`);
    try {
      // Create a BlobServiceClient
      const blobServiceClient = new BlobServiceClient(
        `https://${accountName}.blob.core.windows.net`,
        this.sharedKeyCredential
      );

      // Get the container client
      const containerClient = blobServiceClient.getContainerClient(containerName);

      // Get the blob client
      const blobClient = containerClient.getBlobClient(blobName);

      const streamToBuffer = (readableStream: NodeJS.ReadableStream | null) => {
        return new Promise((resolve, reject) => {
          const chunks: Uint8Array[] = [];
          readableStream?.on("data", (data) => chunks.push(data));
          readableStream?.on("end", () => resolve(Buffer.concat(chunks)));
          readableStream?.on("error", reject);
        });
      }
      const downloadResponse: any = await blobClient.download();
      const downloadedContent = await streamToBuffer(downloadResponse.readableStreamBody);

      // Parse the downloaded Excel content
      const workbook = xlsx.read(downloadedContent, { type: "buffer" });

      // Example: Access the first sheet and convert it to JSON
      const sheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[sheetName];
      const data = xlsx.utils.sheet_to_json(worksheet);

      // console.log("Excel Data:", data);
      return data;

    } catch (error: any) {
      console.error("Error downloading blob:", error.message);
    }
  }
}
