import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";

const s3 = new S3Client({});
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const headers = { "Content-Type": "application/json" };

export const handler = async (event) => {
  try {
    const kind = event.queryStringParameters?.kind;
    const out = await db.send(new ScanCommand({ TableName: process.env.TABLE_NAME }));
    let items = out.Items || [];
    if (kind) items = items.filter((i) => i.kind === kind);
    items.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    items = items.slice(0, 50);
    const safe = [];
    for (const it of items) {
      const { contact, hiddenDetail, photoKey, ...rest } = it;
      if (photoKey) {
        rest.photoUrl = await getSignedUrl(
          s3,
          new GetObjectCommand({ Bucket: process.env.BUCKET_NAME, Key: photoKey }),
          { expiresIn: 3600 }
        );
      }
      safe.push(rest);
    }
    return { statusCode: 200, headers, body: JSON.stringify({ items: safe }) };
  } catch (e) {
    console.error(e);
    return { statusCode: 500, headers, body: JSON.stringify({ error: "Server error" }) };
  }
};
