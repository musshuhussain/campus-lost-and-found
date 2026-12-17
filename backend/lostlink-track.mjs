import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand, GetCommand, UpdateCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "crypto";

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TableName = process.env.TABLE_NAME;
const headers = { "Content-Type": "application/json" };
const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
const norm = (s) => String(s || "").trim().toLowerCase();

async function scanAll() {
  const items = [];
  let key;
  do {
    const r = await db.send(new ScanCommand({ TableName, ExclusiveStartKey: key }));
    items.push(...(r.Items || []));
    key = r.LastEvaluatedKey;
  } while (key);
  return items;
}

function statusOf(item, all) {
  if (item.handedOverAt) return "handed_over";
  if (item.claimedAt) return "claimed";
  if (all.some((r) => r.kind === "request" && r.targetItemId === item.itemId && r.status === "pending")) return "review";
  return "waiting";
}

async function status({ id }) {
  const raw = norm(id);
  if (raw.length < 8) return reply(400, { message: "Enter the full report ID." });
  const all = await scanAll();

  if (raw.startsWith("req-")) {
    const r = all.find((x) => x.kind === "request" && x.itemId.startsWith(raw));
    if (!r) return reply(404, { message: "No request found with that ID." });
    const target = all.find((x) => x.itemId === r.targetItemId) || {};
    return reply(200, {
      type: "request", id: r.itemId.slice(0, 12).toUpperCase(), status: r.status,
      createdAt: r.createdAt, decidedAt: r.decidedAt || null, decisionNote: r.decisionNote || "",
      description: target.description || "",
    });
  }

  const item = all.find((x) => (x.kind === "lost" || x.kind === "found") && x.itemId.startsWith(raw));
  if (!item) return reply(404, { message: "No report found with that ID. Check it and try again." });
  const base = {
    type: item.kind, id: item.itemId.slice(0, 8), description: item.description, place: item.place || "",
    createdAt: item.createdAt, aiType: item.aiType || "", aiColour: item.aiColour || "",
    aiBrand: item.aiBrand || "", aiFeatures: item.aiFeatures || "",
  };
  if (item.kind === "found") {
    return reply(200, { ...base, status: statusOf(item, all), claimedAt: item.claimedAt || null, handedOverAt: item.handedOverAt || null });
  }
  return reply(200, base);
}

async function handover({ id, contact }) {
  const raw = norm(id);
  if (raw.length < 8) return reply(400, { message: "Enter the full report ID." });
  const all = await scanAll();
  const item = all.find((x) => x.kind === "found" && x.itemId.startsWith(raw));
  if (!item) return reply(404, { message: "No found report with that ID." });
  if (item.handedOverAt) return reply(200, { ok: true });
  if ((item.handoverAttempts || 0) >= 5) return reply(429, { message: "Too many attempts. Ask at the campus help desk." });

  if (!item.contact || norm(contact) !== norm(item.contact)) {
    await db.send(new UpdateCommand({
      TableName, Key: { itemId: item.itemId },
      UpdateExpression: "ADD handoverAttempts :one", ExpressionAttributeValues: { ":one": 1 },
    }));
    return reply(403, { message: "That does not match the contact you left on this report." });
  }
  const now = new Date().toISOString();
  await db.send(new UpdateCommand({
    TableName, Key: { itemId: item.itemId },
    UpdateExpression: "SET handedOverAt = :t, claimedAt = if_not_exists(claimedAt, :t)",
    ExpressionAttributeValues: { ":t": now },
  }));
  return reply(200, { ok: true });
}

async function requestReview({ itemId, claim, contact, note }) {
  const c = String(claim || "").trim(), who = String(contact || "").trim(), n = String(note || "").trim();
  if (c.length < 8 || c.length > 300) return reply(400, { message: "Describe the item in a few more words." });
  if (who.length < 5 || who.length > 120) return reply(400, { message: "Add a phone number or email so the coordinator can reach you." });
  if (n.length > 300) return reply(400, { message: "Keep the extra note under 300 characters." });

  const { Item: item } = await db.send(new GetCommand({ TableName, Key: { itemId: String(itemId || "") } }));
  if (!item || item.kind !== "found") return reply(404, { message: "That item is no longer available." });
  if (item.claimedAt) return reply(409, { message: "This item has already been claimed." });

  const all = await scanAll();
  const pending = all.filter((r) => r.kind === "request" && r.targetItemId === item.itemId && r.status === "pending").length;
  if (pending >= 5) return reply(429, { message: "Several people have already asked about this item. Ask at the campus help desk." });

  const requestId = "req-" + randomUUID();
  await db.send(new PutCommand({
    TableName,
    Item: { itemId: requestId, kind: "request", targetItemId: item.itemId, claim: c, claimerContact: who, note: n, status: "pending", createdAt: new Date().toISOString() },
  }));
  return reply(200, { ok: true, requestId: requestId.slice(0, 12).toUpperCase() });
}

export const handler = async (event) => {
  try {
    const body = JSON.parse(event.body || "{}");
    if (body.action === "status") return await status(body);
    if (body.action === "handover") return await handover(body);
    if (body.action === "requestReview") return await requestReview(body);
    return reply(400, { message: "Unknown action." });
  } catch (e) {
    console.error(e);
    return reply(500, { message: "Something went wrong. Try again." });
  }
};
