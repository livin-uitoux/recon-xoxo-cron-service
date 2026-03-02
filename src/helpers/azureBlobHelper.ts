/**
 * Centralized Azure Blob Storage Utility
 * 
 * Provides a unified interface for Azure Blob Storage operations across all services.
 * Supports all features from existing implementations while maintaining backward compatibility.
 * 
 * Features:
 * - File upload with retry logic and optimized performance
 * - Buffer upload for in-memory data
 * - File download with retry logic
 * - Blob deletion with retry logic
 * - Folder deletion (prefix-based)
 * - Blob existence checking
 * - Support for type-based folder structure
 */

import {
  BlobServiceClient,
  StorageSharedKeyCredential,
  BlockBlobClient,
} from "@azure/storage-blob";
import * as fs from "fs";
import * as path from "path";

// Environment variables
const accountName = process.env.AZURE_STORAGE_ACCOUNT_NAME || "YOUR_ACCOUNT_NAME";
const accountKey = process.env.AZURE_STORAGE_ACCOUNT_KEY || "YOUR_ACCOUNT_KEY";
const containerName = process.env.CONTAINER_NAME || "";

/**
 * Azure Blob Storage Helper Class
 * 
 * Centralized utility for all Azure Blob Storage operations.
 * Maintains backward compatibility with existing service implementations.
 */
export class AzureBlobHelper {
  private sharedKeyCredential: StorageSharedKeyCredential;
  private accountName: string;
  private accountKey: string;
  private containerName: string;

  constructor(
    customAccountName?: string,
    customAccountKey?: string,
    customContainerName?: string
  ) {
    this.accountName = customAccountName || accountName;
    this.accountKey = customAccountKey || accountKey;
    this.containerName = customContainerName || containerName;
    this.sharedKeyCredential = new StorageSharedKeyCredential(
      this.accountName,
      this.accountKey
    );
  }

  /**
   * Create BlobServiceClient with optimized retry configuration
   */
  private createBlobServiceClient(options?: {
    retryOptions?: {
      maxTries?: number;
      retryDelayInMs?: number;
      maxRetryDelayInMs?: number;
      tryTimeoutInMs?: number;
    };
  }): BlobServiceClient {
    const defaultRetryOptions = {
      maxTries: 4,
      retryDelayInMs: 300,
      maxRetryDelayInMs: 3000,
      tryTimeoutInMs: 30000,
    };

    return new BlobServiceClient(
      `https://${this.accountName}.blob.core.windows.net`,
      this.sharedKeyCredential,
      {
        retryOptions: options?.retryOptions || defaultRetryOptions,
        keepAliveOptions: {
          enable: true,
        },
      }
    );
  }

  /**
   * Check if blob exists in container
   */
  async checkIfBlobExists(blobName: string): Promise<{
    status: boolean;
    message?: string;
  }> {
    try {
      const blobServiceClient = this.createBlobServiceClient();
      const containerClient = blobServiceClient.getContainerClient(this.containerName);
      const blobClient = containerClient.getBlobClient(blobName);

      const exists = await blobClient.exists();
      return {
        status: exists,
        message: exists
          ? `Blob '${blobName}' already exists.`
          : `Blob '${blobName}' does not exist.`,
      };
    } catch (err: any) {
      console.error("Error checking blob existence:", err.message);
      return {
        status: false,
        message: `Error checking blob: ${err.message}`,
      };
    }
  }

  /**
   * Upload buffer directly to Azure Blob Storage (faster - no disk I/O)
   * 
   * @param buffer - Buffer to upload
   * @param blobName - Name of the blob in Azure
   * @param contentType - MIME type of the content
   * @param retryCount - Number of retry attempts (default: 3)
   * @param checkExists - Whether to check if blob exists before upload (default: false)
   * @returns Upload result with status and URL
   */
  async uploadBuffer(
    buffer: Buffer,
    blobName: string,
    contentType: string,
    retryCount: number = 3,
    checkExists: boolean = false
  ): Promise<{
    status: boolean;
    message: string;
    url?: string;
  }> {
    let lastError: any = null;

    for (let attempt = 1; attempt <= retryCount; attempt++) {
      try {
        // Check if blob exists (optional)
        if (checkExists) {
          const existsCheck = await this.checkIfBlobExists(blobName);
          if (existsCheck.status) {
            return {
              status: false,
              message: existsCheck.message || `Blob '${blobName}' already exists.`,
            };
          }
        }

        const blobServiceClient = this.createBlobServiceClient();
        const containerClient = blobServiceClient.getContainerClient(this.containerName);
        await containerClient.createIfNotExists();

        const blockBlobClient = containerClient.getBlockBlobClient(blobName);

        const bufferSizeInMB = buffer.length / (1024 * 1024);
        console.log(`📤 Uploading buffer directly - Size: ${bufferSizeInMB.toFixed(2)} MB`);

        const uploadOptions = {
          blobHTTPHeaders: {
            blobContentType: contentType,
          },
          metadata: {
            uploadedAt: new Date().toISOString(),
            fileSize: buffer.length.toString(),
          },
          tier: "Hot",
        };

        await blockBlobClient.uploadData(buffer, uploadOptions);

        const blobUrl = `https://${this.accountName}.blob.core.windows.net/${this.containerName}/${blobName}`;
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
          await new Promise((resolve) => setTimeout(resolve, waitTime));
        }
      }
    }

    return {
      status: false,
      message: lastError?.message || "Upload failed after multiple attempts",
    };
  }

  /**
   * Upload file to Azure Blob Storage with optimized performance and retry logic
   * 
   * @param filePath - Local file path to upload
   * @param blobName - Name of the blob in Azure
   * @param contentType - MIME type of the content
   * @param options - Upload options
   * @returns Upload result with status and URL
   */
  async uploadFile(
    filePath: string,
    blobName: string,
    contentType: string,
    options?: {
      retryCount?: number;
      checkExists?: boolean;
      type?: string; // For folder structure: type/${blobName}
      skipOptimization?: boolean; // Skip performance optimizations for small files
    }
  ): Promise<{
    status: boolean;
    message: string;
    url?: string;
  }> {
    const retryCount = options?.retryCount || 3;
    const checkExists = options?.checkExists || false;
    const type = options?.type || "";
    const skipOptimization = options?.skipOptimization || false;

    // Apply type-based folder structure if provided
    const finalBlobName = type ? `${type}/${blobName}` : blobName;

    let lastError: any = null;

    for (let attempt = 1; attempt <= retryCount; attempt++) {
      try {
        // Check if blob exists (optional)
        if (checkExists) {
          const existsCheck = await this.checkIfBlobExists(finalBlobName);
          if (existsCheck.status) {
            return {
              status: false,
              message: existsCheck.message || `Blob '${finalBlobName}' already exists.`,
            };
          }
        }

        const blobServiceClient = this.createBlobServiceClient();
        const containerClient = blobServiceClient.getContainerClient(this.containerName);
        await containerClient.createIfNotExists();

        const blockBlobClient = containerClient.getBlockBlobClient(finalBlobName);

        // Get file size
        const stats = fs.statSync(filePath);
        const fileSizeInMB = stats.size / (1024 * 1024);
        const fileSizeInBytes = stats.size;

        console.log(`📤 Upload attempt ${attempt}/${retryCount} - File size: ${fileSizeInMB.toFixed(2)} MB`);

        // Optimized upload for large files
        if (!skipOptimization && fileSizeInMB > 20) {
          // Determine buffer size and concurrency based on file size
          let bufferSize: number;
          let maxConcurrency: number;

          if (fileSizeInMB > 200) {
            bufferSize = 32 * 1024 * 1024; // 32MB
            maxConcurrency = 5;
          } else if (fileSizeInMB > 100) {
            bufferSize = 16 * 1024 * 1024; // 16MB
            maxConcurrency = 5;
          } else if (fileSizeInMB > 50) {
            bufferSize = 8 * 1024 * 1024; // 8MB
            maxConcurrency = 4;
          } else {
            bufferSize = 8 * 1024 * 1024; // 8MB
            maxConcurrency = 10;
          }

          // Create optimized read stream
          const readStream = fs.createReadStream(filePath, {
            highWaterMark: bufferSize,
            autoClose: true,
            flags: "r",
          });

          // Track upload progress
          let uploadedBytes = 0;
          const startTime = Date.now();
          let lastProgressLog = 0;

          readStream.on("data", (chunk: Buffer) => {
            uploadedBytes += chunk.length;
            const progress = (uploadedBytes / fileSizeInBytes) * 100;
            if (progress - lastProgressLog >= 5 || uploadedBytes === fileSizeInBytes) {
              const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
              const speed = (uploadedBytes / (1024 * 1024) / parseFloat(elapsed)).toFixed(2);
              console.log(
                `📊 Upload progress: ${progress.toFixed(2)}% (${(uploadedBytes / (1024 * 1024)).toFixed(2)} MB / ${fileSizeInMB.toFixed(2)} MB) - Speed: ${speed} MB/s`
              );
              lastProgressLog = progress;
            }
          });

          readStream.on("error", (streamError: any) => {
            console.error("❌ Stream error:", streamError);
            throw streamError;
          });

          const uploadOptions = {
            blobHTTPHeaders: {
              blobContentType: contentType,
            },
            maxSingleShotSize: 100 * 1024 * 1024, // 100MB
            metadata: {
              uploadedAt: new Date().toISOString(),
              fileSize: fileSizeInBytes.toString(),
            },
            tier: "Hot",
          };

          const uploadTimeout = Math.min(
            Math.max(10 * 60 * 1000, fileSizeInMB * 1.5 * 60 * 1000),
            3 * 60 * 60 * 1000 // Max 3 hours
          );

          const uploadPromise = blockBlobClient.uploadStream(
            readStream,
            bufferSize,
            maxConcurrency,
            uploadOptions
          );

          const timeoutPromise = new Promise((_, reject) => {
            setTimeout(() => {
              readStream.destroy();
              reject(new Error(`Upload timeout after ${uploadTimeout / 1000 / 60} minutes`));
            }, uploadTimeout);
          });

          await Promise.race([uploadPromise, timeoutPromise]);
          readStream.destroy();
        } else {
          // Simple upload for small files
          const uploadPromise = blockBlobClient.uploadFile(filePath, {
            blobHTTPHeaders: {
              blobContentType: contentType,
            },
          });

          const timeoutPromise = new Promise((_, reject) => {
            setTimeout(() => {
              reject(new Error("Upload timeout after 5 minutes"));
            }, 5 * 60 * 1000);
          });

          await Promise.race([uploadPromise, timeoutPromise]);
        }

        const blobUrl = `https://${this.accountName}.blob.core.windows.net/${this.containerName}/${finalBlobName}`;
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
          await new Promise((resolve) => setTimeout(resolve, waitTime));
        }
      }
    }

    console.error("❌ All upload attempts failed");
    return {
      status: false,
      message: lastError?.message || "Upload failed after multiple attempts",
    };
  }

  /**
   * Delete blob from Azure Blob Storage
   * 
   * @param blobName - Name of the blob to delete
   * @returns Delete result with status and message
   */
  async deleteFile(blobName: string): Promise<{
    status: boolean;
    message: string;
  }> {
    try {
      const blobServiceClient = this.createBlobServiceClient({
        retryOptions: {
          maxTries: 5,
          retryDelayInMs: 3000,
          maxRetryDelayInMs: 10000,
        },
      });

      const containerClient = blobServiceClient.getContainerClient(this.containerName);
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

  /**
   * Download blob to local file
   * 
   * @param blobName - Name of the blob to download
   * @param localFilePath - Local file path to save the blob
   * @returns Download result with status and message
   */
  async downloadBlobToFile(
    blobName: string,
    localFilePath: string
  ): Promise<{
    status: boolean;
    message: string;
  }> {
    try {
      // Trim blob name
      blobName = blobName.trim();

      // Check if blob exists
      const existsCheck = await this.checkIfBlobExists(blobName);
      if (!existsCheck.status) {
        return { status: false, message: existsCheck.message || "Blob not found" };
      }

      // Ensure directory exists
      const directoryPath = path.dirname(localFilePath);
      if (!fs.existsSync(directoryPath)) {
        fs.mkdirSync(directoryPath, { recursive: true });
        console.log(`📁 Created directory: ${directoryPath}`);
      }

      const blobServiceClient = this.createBlobServiceClient({
        retryOptions: {
          maxTries: 5,
          retryDelayInMs: 3000,
          maxRetryDelayInMs: 10000,
        },
      });

      const containerClient = blobServiceClient.getContainerClient(this.containerName);
      const blobClient = containerClient.getBlobClient(blobName);

      // Warm up the blob
      await blobClient.getProperties();

      // Download the blob
      await blobClient.downloadToFile(localFilePath);
      console.log(`✅ Blob downloaded successfully to "${localFilePath}"`);
      return { status: true, message: "Download successfully" };
    } catch (error: any) {
      console.error("❌ Error downloading blob:", error.message);
      return { status: false, message: error.message || "Failed to download blob" };
    }
  }

  /**
   * Get file from blob and return as JSON (for Excel files)
   * 
   * @param blobName - Name of the blob to download
   * @returns JSON data from Excel file
   */
  async getFileFromBlob(blobName: string): Promise<any> {
    try {
      // Dynamically import xlsx to handle cases where it's not installed
      let xlsx: any;
      try {
        xlsx = require("xlsx");
      } catch (err) {
        throw new Error("xlsx package is not installed. Please install it: npm install xlsx");
      }

      const blobServiceClient = this.createBlobServiceClient({
        retryOptions: {
          maxTries: 5,
          retryDelayInMs: 3000,
          maxRetryDelayInMs: 10000,
        },
      });

      const containerClient = blobServiceClient.getContainerClient(this.containerName);
      const blobClient = containerClient.getBlobClient(blobName);

      // Warm up the blob
      await blobClient.getProperties();

      const streamToBuffer = (readableStream: NodeJS.ReadableStream | null) => {
        return new Promise((resolve, reject) => {
          const chunks: Uint8Array[] = [];
          readableStream?.on("data", (data) => chunks.push(data));
          readableStream?.on("end", () => resolve(Buffer.concat(chunks)));
          readableStream?.on("error", reject);
        });
      };

      const downloadResponse: any = await blobClient.download();
      const downloadedContent = await streamToBuffer(downloadResponse.readableStreamBody);

      // Parse Excel content
      const workbook = xlsx.read(downloadedContent, { type: "buffer" });
      const sheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[sheetName];
      const data = xlsx.utils.sheet_to_json(worksheet);

      return data;
    } catch (error: any) {
      console.error("Error downloading blob:", error.message);
      throw error;
    }
  }

  /**
   * Delete all blobs with a given prefix (folder-like structure)
   * 
   * @param prefix - Prefix to match blobs (e.g., "folder/")
   * @returns Delete result with status and message
   */
  async deleteFolder(prefix: string): Promise<{
    status: boolean;
    message: string;
  }> {
    try {
      const blobServiceClient = this.createBlobServiceClient({
        retryOptions: {
          maxTries: 5,
          retryDelayInMs: 3000,
          maxRetryDelayInMs: 10000,
        },
      });

      const containerClient = blobServiceClient.getContainerClient(this.containerName);
      const blobsToDelete: string[] = [];

      // List all blobs with the given prefix
      for await (const blob of containerClient.listBlobsFlat({ prefix })) {
        blobsToDelete.push(blob.name);
      }

      if (blobsToDelete.length === 0) {
        console.log(`No blobs found under prefix "${prefix}"`);
        return { status: false, message: "No blobs found under this folder." };
      }

      // Delete blobs
      for (const blobName of blobsToDelete) {
        const blobClient = containerClient.getBlockBlobClient(blobName);
        await blobClient.deleteIfExists();
        console.log(`Deleted blob: ${blobName}`);
      }

      return { status: true, message: `Deleted all blobs under folder: ${prefix}` };
    } catch (err: any) {
      console.error("Error deleting folder:", err.message);
      return { status: false, message: err.message };
    }
  }
}

/**
 * Default instance for backward compatibility
 * Maintains the same interface as existing Azure class
 */
export default class Azure {
  private helper: AzureBlobHelper;

  constructor() {
    this.helper = new AzureBlobHelper();
  }

  get sharedKeyCredential() {
    return (this.helper as any).sharedKeyCredential;
  }

  // Backward compatible methods
  async uploadFile(
    filePath: string,
    blobName: string,
    contentType: string,
    typeOrRetryCount?: string | number,
    retryCount?: number
  ): Promise<{
    status: boolean;
    message: string;
    url?: string;
  }> {
    // Handle different signatures from different services
    if (typeof typeOrRetryCount === "string") {
      // recon-report signature: uploadFile(filePath, blobName, contentType, type)
      return this.helper.uploadFile(filePath, blobName, contentType, {
        type: typeOrRetryCount,
        checkExists: true,
      });
    } else if (typeof typeOrRetryCount === "number") {
      // recon-xoxo-engine signature: uploadFile(filePath, blobName, contentType, retryCount)
      return this.helper.uploadFile(filePath, blobName, contentType, {
        retryCount: typeOrRetryCount,
        checkExists: false,
      });
    } else {
      // master-core-service/api-gateway signature: uploadFile(filePath, blobName, contentType)
      return this.helper.uploadFile(filePath, blobName, contentType, {
        checkExists: true,
      });
    }
  }

  async uploadBuffer(
    buffer: Buffer,
    blobName: string,
    contentType: string,
    retryCount: number = 3
  ): Promise<{
    status: boolean;
    message: string;
    url?: string;
  }> {
    return this.helper.uploadBuffer(buffer, blobName, contentType, retryCount, false);
  }

  async deleteFile(blobName: string): Promise<{
    status: boolean;
    message: string;
  }> {
    return this.helper.deleteFile(blobName);
  }

  async downloadBlobToFile(
    blobName: string,
    localFilePath?: string
  ): Promise<{
    status: boolean;
    message: string;
  }> {
    // Handle different signatures
    if (localFilePath) {
      // recon-report/master-core-service signature: downloadBlobToFile(blobName, localFilePath)
      return this.helper.downloadBlobToFile(blobName, localFilePath);
    } else {
      // api-gateway signature: downloadBlobToFile(blobName) - uses default path
      const defaultPath = path.join(__dirname, `../../logs/out1.log`);
      return this.helper.downloadBlobToFile(blobName, defaultPath);
    }
  }

  async downloadBlobToFileNew(
    blobName: string,
    localFilePath: string
  ): Promise<{
    status: boolean;
    message: string;
  }> {
    return this.helper.downloadBlobToFile(blobName, localFilePath);
  }

  async getFileFromBlob(blobName: string): Promise<any> {
    return this.helper.getFileFromBlob(blobName);
  }

  async deleteFolder(prefix: string): Promise<{
    status: boolean;
    message: string;
  }> {
    return this.helper.deleteFolder(prefix);
  }
}

