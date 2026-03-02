/**
 * Centralized File Validation Utility
 * 
 * Provides standardized file validation for size, type, and naming across all services.
 * Supports service-specific overrides while maintaining consistency.
 */

import * as path from "path";

/**
 * File validation configuration
 */
export interface FileValidationConfig {
  maxFileSize?: number; // in bytes
  allowedExtensions?: string[]; // e.g., ['.csv', '.xlsx', '.txt']
  allowedMimeTypes?: string[]; // e.g., ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
  maxFileCount?: number;
  requireUniqueName?: boolean; // Whether to require unique file names
}

/**
 * Default validation rules
 * Can be overridden per service or use case
 */
export const DEFAULT_VALIDATION_RULES: FileValidationConfig = {
  maxFileSize: 300 * 1024 * 1024, // 300MB (backend default)
  allowedExtensions: [".csv", ".xlsx", ".txt", ".xls"],
  allowedMimeTypes: [
    "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // XLSX
    "application/vnd.ms-excel", // XLS
    "text/plain", // TXT
  ],
  maxFileCount: 10,
  requireUniqueName: false,
};

/**
 * Frontend validation rules (typically more restrictive)
 */
export const FRONTEND_VALIDATION_RULES: FileValidationConfig = {
  maxFileSize: 150 * 1024 * 1024, // 150MB (frontend default)
  allowedExtensions: [".csv", ".xlsx", ".txt", ".xls"],
  allowedMimeTypes: [
    "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel",
    "text/plain",
  ],
  maxFileCount: 10,
  requireUniqueName: false,
};

/**
 * API Gateway validation rules
 */
export const API_GATEWAY_VALIDATION_RULES: FileValidationConfig = {
  maxFileSize: 100 * 1024 * 1024, // 100MB
  allowedExtensions: [".csv", ".xlsx", ".txt", ".xls"],
  allowedMimeTypes: [
    "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel",
    "text/plain",
  ],
  maxFileCount: 10,
  requireUniqueName: false,
};

/**
 * File validation result
 */
export interface FileValidationResult {
  valid: boolean;
  error?: string;
  details?: {
    fileSize?: number;
    fileExtension?: string;
    mimeType?: string;
  };
}

/**
 * Validate file size
 */
export function validateFileSize(
  fileSize: number,
  maxFileSize: number
): { valid: boolean; error?: string } {
  if (fileSize > maxFileSize) {
    const maxSizeMB = maxFileSize / (1024 * 1024);
    return {
      valid: false,
      error: `File size exceeds the ${maxSizeMB} MB limit.`,
    };
  }
  return { valid: true };
}

/**
 * Validate file extension
 */
export function validateFileExtension(
  fileName: string,
  allowedExtensions: string[]
): { valid: boolean; error?: string; extension?: string } {
  const fileExtension = path.extname(fileName).toLowerCase();
  const normalizedExtensions = allowedExtensions.map((ext) => ext.toLowerCase());

  if (!normalizedExtensions.includes(fileExtension)) {
    return {
      valid: false,
      error: `Invalid file extension. Allowed extensions: ${allowedExtensions.join(", ")}`,
      extension: fileExtension,
    };
  }

  return { valid: true, extension: fileExtension };
}

/**
 * Validate MIME type
 */
export function validateMimeType(
  mimeType: string,
  allowedMimeTypes: string[]
): { valid: boolean; error?: string } {
  if (!allowedMimeTypes.includes(mimeType)) {
    return {
      valid: false,
      error: `Invalid file type. Only ${allowedMimeTypes.map((t) => t.split("/")[1] || t).join(", ")} files are allowed.`,
    };
  }
  return { valid: true };
}

/**
 * Validate file name (sanitize and ensure uniqueness if required)
 */
export function validateFileName(
  fileName: string,
  requireUnique: boolean = false
): { valid: boolean; error?: string; sanitized?: string } {
  if (!fileName || fileName.trim().length === 0) {
    return {
      valid: false,
      error: "File name cannot be empty.",
    };
  }

  // Sanitize file name (remove spaces, special characters)
  const sanitized = fileName
    .replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9._-]/g, "")
    .trim();

  if (sanitized.length === 0) {
    return {
      valid: false,
      error: "File name contains only invalid characters.",
    };
  }

  return {
    valid: true,
    sanitized: sanitized,
  };
}

/**
 * Generate unique file name with timestamp
 */
export function generateUniqueFileName(
  originalFileName: string,
  addTimestamp: boolean = true
): string {
  const originalExt = path.extname(originalFileName);
  const baseName = path.basename(originalFileName, originalExt).replace(/\s+/g, "_");
  const sanitizedBaseName = baseName.replace(/[^a-zA-Z0-9._-]/g, "");

  if (addTimestamp) {
    return `${Date.now()}_${sanitizedBaseName}${originalExt}`;
  }

  return `${sanitizedBaseName}${originalExt}`;
}

/**
 * Comprehensive file validation
 * 
 * @param file - File object with name, size, mimetype properties
 * @param config - Validation configuration (uses defaults if not provided)
 * @returns Validation result
 */
export function validateFile(
  file: {
    name: string;
    size: number;
    mimetype?: string;
  },
  config?: Partial<FileValidationConfig>
): FileValidationResult {
  const validationConfig: FileValidationConfig = {
    ...DEFAULT_VALIDATION_RULES,
    ...config,
  };

  // Validate file size
  if (validationConfig.maxFileSize) {
    const sizeValidation = validateFileSize(file.size, validationConfig.maxFileSize);
    if (!sizeValidation.valid) {
      return {
        valid: false,
        error: sizeValidation.error,
        details: {
          fileSize: file.size,
        },
      };
    }
  }

  // Validate file extension
  if (validationConfig.allowedExtensions && validationConfig.allowedExtensions.length > 0) {
    const extensionValidation = validateFileExtension(file.name, validationConfig.allowedExtensions);
    if (!extensionValidation.valid) {
      return {
        valid: false,
        error: extensionValidation.error,
        details: {
          fileExtension: extensionValidation.extension,
        },
      };
    }
  }

  // Validate MIME type (if provided)
  if (file.mimetype && validationConfig.allowedMimeTypes && validationConfig.allowedMimeTypes.length > 0) {
    const mimeValidation = validateMimeType(file.mimetype, validationConfig.allowedMimeTypes);
    if (!mimeValidation.valid) {
      return {
        valid: false,
        error: mimeValidation.error,
        details: {
          mimeType: file.mimetype,
        },
      };
    }
  }

  // Validate file name
  const nameValidation = validateFileName(file.name, validationConfig.requireUniqueName);
  if (!nameValidation.valid) {
    return {
      valid: false,
      error: nameValidation.error,
    };
  }

  return {
    valid: true,
    details: {
      fileSize: file.size,
      fileExtension: path.extname(file.name).toLowerCase(),
      mimeType: file.mimetype,
    },
  };
}

/**
 * Validate multiple files
 * 
 * @param files - Array of file objects
 * @param config - Validation configuration
 * @returns Validation result for all files
 */
export function validateFiles(
  files: Array<{
    name: string;
    size: number;
    mimetype?: string;
  }>,
  config?: Partial<FileValidationConfig>
): {
  valid: boolean;
  errors?: string[];
  results: FileValidationResult[];
} {
  const validationConfig: FileValidationConfig = {
    ...DEFAULT_VALIDATION_RULES,
    ...config,
  };

  // Check file count
  if (validationConfig.maxFileCount && files.length > validationConfig.maxFileCount) {
    return {
      valid: false,
      errors: [`Maximum ${validationConfig.maxFileCount} files allowed.`],
      results: [],
    };
  }

  const results: FileValidationResult[] = [];
  const errors: string[] = [];

  for (const file of files) {
    const result = validateFile(file, validationConfig);
    results.push(result);

    if (!result.valid && result.error) {
      errors.push(`${file.name}: ${result.error}`);
    }
  }

  return {
    valid: errors.length === 0,
    errors: errors.length > 0 ? errors : undefined,
    results,
  };
}

/**
 * Get validation rules for a specific service
 */
export function getValidationRules(service: "default" | "frontend" | "api-gateway"): FileValidationConfig {
  switch (service) {
    case "frontend":
      return FRONTEND_VALIDATION_RULES;
    case "api-gateway":
      return API_GATEWAY_VALIDATION_RULES;
    default:
      return DEFAULT_VALIDATION_RULES;
  }
}

