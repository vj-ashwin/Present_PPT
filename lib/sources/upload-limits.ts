/**
 * Upload limits shared by the browser splitter and the server ingestion route.
 *
 * Vercel Hobby caps a serverless request body at 4.5 MB and a function at
 * 60 seconds. Files are split in the browser so each part stays comfortably
 * below both limits without paid object storage.
 */
export const SOURCE_MAX_FILE_BYTES = 100 * 1024 * 1024;
export const FILE_SPLIT_THRESHOLD_BYTES = Math.floor(3.2 * 1024 * 1024);
export const FILE_PART_MAX_BYTES = Math.floor(3.5 * 1024 * 1024);
export const DIRECT_FILE_MAX_BYTES = Math.floor(3.5 * 1024 * 1024);
export const MAX_SOURCE_REQUEST_BYTES = 4 * 1024 * 1024;
export const SOURCE_MAX_PARTS = 500;

export const PDF_SPLIT_THRESHOLD_PAGES = 20;
export const PDF_PART_MAX_PAGES = 25;
export const PPTX_SPLIT_THRESHOLD_SLIDES = 20;
export const PPTX_PART_MAX_SLIDES = 20;
export const DOCX_PART_MAX_CHARS = 15_000;
