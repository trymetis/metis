import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";

import { FRESH, IMMUTABLE, keyOf, MANIFEST, manifestSchema, nextManifest } from "./bucket.ts";
import { CAPTURE, readCapture } from "./capture.ts";

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`[docs-images] ${name} is not set`);
  return value;
}

function isStatus(error: unknown, status: number): boolean {
  return error instanceof S3ServiceException && error.$metadata.httpStatusCode === status;
}

async function main() {
  const dir = resolve(process.argv[2] ?? CAPTURE);
  const bucket = env("R2_BUCKET");
  const s3 = new S3Client({
    endpoint: `https://${env("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
    region: "auto",
    forcePathStyle: true,
    credentials: {
      accessKeyId: env("AWS_ACCESS_KEY_ID"),
      secretAccessKey: env("AWS_SECRET_ACCESS_KEY"),
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

  const images = await readCapture(dir);

  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: MANIFEST }));
  const body = await res.Body?.transformToString();
  if (!body || !res.ETag) throw new Error(`[docs-images] ${MANIFEST} came back empty`);
  const previous = manifestSchema.parse(JSON.parse(body));

  const next = nextManifest(previous, images);
  const stored = new Set([
    ...Object.values(previous.images).map((entry) => entry.key),
    ...previous.retained,
  ]);
  const uploads = images.filter((image) => !stored.has(keyOf(image)));
  const live = new Set(Object.values(next.images).map((entry) => entry.key));
  const deletions = previous.retained.filter((key) => !live.has(key));
  console.log(
    `[docs-images] ${images.length} images: ${uploads.length} to upload, ${next.retained.length} kept from the last run, ${deletions.length} to delete`,
  );

  for (const image of uploads) {
    const key = keyOf(image);
    try {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: await readFile(image.file),
          ContentType: "image/webp",
          CacheControl: IMMUTABLE,
          IfNoneMatch: "*",
        }),
      );
    } catch (error) {
      if (!isStatus(error, 412)) throw error;
    }
    console.log(`[docs-images] uploaded ${key}`);
  }

  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: MANIFEST,
        Body: `${JSON.stringify(next, null, 2)}\n`,
        ContentType: "application/json; charset=utf-8",
        CacheControl: FRESH,
        IfMatch: res.ETag,
      }),
    );
  } catch (error) {
    if (isStatus(error, 412))
      throw new Error(`[docs-images] ${MANIFEST} changed during this run; run it again`, {
        cause: error,
      });
    throw error;
  }
  console.log(`[docs-images] wrote ${MANIFEST}`);

  for (const key of deletions) {
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    console.log(`[docs-images] deleted ${key}`);
  }
}

await main();
