import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const UPLOAD_URL_TTL_SECONDS = 5 * 60;
const DOWNLOAD_URL_TTL_SECONDS = 15 * 60;

/**
 * Thin wrapper over Cloudflare R2 (S3-compatible) via the AWS SDK. Same
 * leave-it-blank-in-dev convention `MailService` already uses for
 * `RESEND_API_KEY`: when `R2_*` env vars are unset, the client is never
 * constructed and every call throws a clear `ServiceUnavailableException`
 * instead of crashing on a missing config value deep inside the SDK.
 *
 * Unlike mail, there's no meaningful "log instead of send" fallback for a
 * file upload — a résumé has to land somewhere real — so this fails loudly
 * rather than silently, on purpose.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client | null;
  private readonly bucket: string | null;

  constructor(private readonly config: ConfigService) {
    const accountId = this.config.get<string>('R2_ACCOUNT_ID');
    const accessKeyId = this.config.get<string>('R2_ACCESS_KEY_ID');
    const secretAccessKey = this.config.get<string>('R2_SECRET_ACCESS_KEY');
    this.bucket = this.config.get<string>('R2_BUCKET') ?? null;

    if (accountId && accessKeyId && secretAccessKey && this.bucket) {
      this.client = new S3Client({
        region: 'auto',
        endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId, secretAccessKey },
      });
    } else {
      this.client = null;
      this.logger.warn('R2 storage is not configured — résumé/photo upload and download will fail.');
    }
  }

  private requireClient(): { client: S3Client; bucket: string } {
    if (!this.client || !this.bucket) {
      throw new ServiceUnavailableException('File upload is not configured.');
    }
    return { client: this.client, bucket: this.bucket };
  }

  /** `contentLength`, when given, is signed into the URL — R2 then rejects a
   * PUT whose body isn't exactly that size, which is the only way to cap an
   * upload that never passes through this API. */
  async getUploadUrl(key: string, contentType: string, contentLength?: number): Promise<string> {
    const { client, bucket } = this.requireClient();
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: contentType,
      ContentLength: contentLength,
    });
    return getSignedUrl(client, command, { expiresIn: UPLOAD_URL_TTL_SECONDS });
  }

  async getDownloadUrl(key: string): Promise<string> {
    const { client, bucket } = this.requireClient();
    const command = new GetObjectCommand({ Bucket: bucket, Key: key });
    return getSignedUrl(client, command, { expiresIn: DOWNLOAD_URL_TTL_SECONDS });
  }
}
