import Fastify, { type FastifyInstance } from "fastify";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseClient } from "../../config/supabase";
import { registerAuth } from "../../plugins/auth";
import { invitationRoutes } from "./invitations.routes";

vi.mock("../../config/supabase", () => ({
  createSupabaseClient: vi.fn(),
}));

const mockedCreateClient = vi.mocked(createSupabaseClient);

const businessId = "11111111-1111-4111-8111-111111111111";
const branchId = "33333333-3333-4333-8333-333333333333";
const invitationId = "44444444-4444-4444-8444-444444444444";
const userId = "test-user-id";

type QueryResult = {
  data: any;
  error: any;
};

function createQuery(result: QueryResult) {
  const query: any = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    order: vi.fn(() => query),
    in: vi.fn(() => query),
    insert: vi.fn(() => query),
    update: vi.fn(() => query),
    maybeSingle: vi.fn(async () => result),
    single: vi.fn(async () => result),
    then: (resolve: any, reject: any) =>
      Promise.resolve(result).then(resolve, reject),
  };

  return query;
}

describe("Business invitation routes", () => {
  let app: FastifyInstance;
  let rpc: ReturnType<typeof vi.fn>;
  let from: ReturnType<typeof vi.fn>;
  let responses: Map<string, QueryResult[]>;

  const originalPortalUrl = process.env.BUSINESS_PORTAL_URL;

  const queueResponse = (table: string, result: QueryResult) => {
    const queued = responses.get(table) ?? [];
    queued.push(result);
    responses.set(table, queued);
  };

  const headers = {
    authorization: "Bearer valid-token",
  };

  const memberResponse = (role = "owner"): QueryResult => ({
    data: { role },
    error: null,
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    responses = new Map();

    app = Fastify();
    rpc = vi.fn().mockResolvedValue({ data: null, error: null });

    from = vi.fn((table: string) => {
      const queued = responses.get(table) ?? [];
      const result =
        queued.shift() ??
        (table === "business_members"
          ? memberResponse()
          : { data: null, error: null });

      responses.set(table, queued);
      return createQuery(result);
    });

    mockedCreateClient.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: {
            user: { id: userId, email: "test@example.com" },
          },
          error: null,
        }),
      },
      from,
      rpc,
    } as never);

    await registerAuth(app);
    await invitationRoutes(app);
  });

  afterEach(async () => {
    await app.close();

    if (originalPortalUrl === undefined) {
      delete process.env.BUSINESS_PORTAL_URL;
    } else {
      process.env.BUSINESS_PORTAL_URL = originalPortalUrl;
    }
  });

  it("lists invitations and resolves branch names and expired statuses", async () => {
    queueResponse("business_invitations", {
      data: [
        {
          id: invitationId,
          email: "expired@example.com",
          role: "staff",
          branch_id: branchId,
          status: "pending",
          expires_at: "2020-01-01T00:00:00.000Z",
          created_at: "2020-01-01T00:00:00.000Z",
        },
        {
          id: "55555555-5555-4555-8555-555555555555",
          email: "admin@example.com",
          role: "admin",
          branch_id: null,
          status: "pending",
          expires_at: "2099-01-01T00:00:00.000Z",
          created_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      error: null,
    });

    queueResponse("branches", {
      data: [{ id: branchId, name: "Main Branch" }],
      error: null,
    });

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/businesses/${businessId}/invitations`,
      headers,
    });

    expect(response.statusCode).toBe(200);

    const body = response.json();
    expect(body.invitations).toHaveLength(2);
    expect(body.invitations[0].status).toBe("expired");
    expect(body.invitations[0].branch_name).toBe("Main Branch");
    expect(body.invitations[1].branch_name).toBe("All branches");
    expect(body.invitations[1].status).toBe("pending");
  });

  it("rejects an invalid business ID when listing invitations", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/businesses/invalid-id/invitations",
      headers,
    });

    expect(response.statusCode).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });

  it("denies invitation listing to staff members", async () => {
    queueResponse("business_members", memberResponse("staff"));

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/businesses/${businessId}/invitations`,
      headers,
    });

    expect(response.statusCode).toBe(403);
  });

  it("revokes a pending invitation", async () => {
    queueResponse("business_invitations", {
      data: { id: invitationId },
      error: null,
    });

    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/businesses/${businessId}/invitations/${invitationId}/revoke`,
      headers,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().success).toBe(true);
  });

  it("returns 404 when the pending invitation cannot be found for revocation", async () => {
    queueResponse("business_invitations", {
      data: null,
      error: null,
    });

    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/businesses/${businessId}/invitations/${invitationId}/revoke`,
      headers,
    });

    expect(response.statusCode).toBe(404);
  });

  it("creates an admin invitation and stores only a token hash", async () => {
    delete process.env.BUSINESS_PORTAL_URL;

    queueResponse("business_invitations", {
      data: {
        id: invitationId,
        email: "admin@example.com",
        role: "admin",
        branch_id: null,
        expires_at: "2099-01-01T00:00:00.000Z",
      },
      error: null,
    });

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/businesses/${businessId}/invitations`,
      headers,
      payload: {
        email: " ADMIN@EXAMPLE.COM ",
        role: "admin",
      },
    });

    expect(response.statusCode).toBe(201);

    const body = response.json();
    expect(body.invitation_token).toMatch(/^[a-f0-9]{64}$/);
    expect(body.invitation.email).toBe("admin@example.com");

    const insertCall = from.mock.results
      .map((result) => result.value)
      .find((query: any) => query.insert.mock.calls.length > 0);

    expect(insertCall).toBeDefined();

    const inserted = insertCall.insert.mock.calls[0][0];
    expect(inserted.email).toBe("admin@example.com");
    expect(inserted.token_hash).toBe(
      createHash("sha256").update(body.invitation_token).digest("hex"),
    );
    expect(inserted.token_hash).not.toBe(body.invitation_token);
    expect(inserted.invited_by).toBe(userId);
  });

  it("creates a manager invitation with a shareable registration URL", async () => {
    process.env.BUSINESS_PORTAL_URL = "https://portal.example.com/";

    queueResponse("branches", {
      data: { id: branchId },
      error: null,
    });

    queueResponse("business_invitations", {
      data: {
        id: invitationId,
        email: "manager@example.com",
        role: "manager",
        branch_id: branchId,
        expires_at: "2099-01-01T00:00:00.000Z",
      },
      error: null,
    });

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/businesses/${businessId}/invitations`,
      headers,
      payload: {
        email: "manager@example.com",
        role: "manager",
        branch_id: branchId,
      },
    });

    expect(response.statusCode).toBe(201);

    const body = response.json();
    expect(body.invitation_url).toMatch(
      /^https:\/\/portal\.example\.com\/register\?invite=[a-f0-9]{64}$/,
    );
    expect(body.invitation_token).toBeUndefined();
  });

  it("rejects invalid email addresses", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/businesses/${businessId}/invitations`,
      headers,
      payload: {
        email: "not-an-email",
        role: "admin",
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it("rejects admin invitations with branch assignments", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/businesses/${businessId}/invitations`,
      headers,
      payload: {
        email: "admin@example.com",
        role: "admin",
        branch_id: branchId,
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it("rejects manager invitations without a branch assignment", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/businesses/${businessId}/invitations`,
      headers,
      payload: {
        email: "manager@example.com",
        role: "manager",
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it("rejects a branch that does not belong to the business", async () => {
    queueResponse("branches", {
      data: null,
      error: null,
    });

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/businesses/${businessId}/invitations`,
      headers,
      payload: {
        email: "staff@example.com",
        role: "staff",
        branch_id: branchId,
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns 409 when a pending invitation already exists", async () => {
    queueResponse("business_invitations", {
      data: null,
      error: { code: "23505", message: "Duplicate invitation" },
    });

    const response = await app.inject({
      method: "POST",
      url: `/api/v1/businesses/${businessId}/invitations`,
      headers,
      payload: {
        email: "admin@example.com",
        role: "admin",
      },
    });

    expect(response.statusCode).toBe(409);
  });

  it("accepts an invitation using the SHA-256 token hash", async () => {
    const token = "a".repeat(64);
    const membership = { id: "membership-id", role: "staff" };

    rpc.mockResolvedValue({
      data: membership,
      error: null,
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/invitations/accept",
      headers,
      payload: { token },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().membership).toEqual(membership);
    expect(rpc).toHaveBeenCalledWith("accept_business_invitation", {
      invitation_token_hash: createHash("sha256").update(token).digest("hex"),
    });
  });

  it("rejects malformed invitation tokens", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/invitations/accept",
      headers,
      payload: { token: "invalid-token" },
    });

    expect(response.statusCode).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("marks expired invitations and returns an expiry response", async () => {
    rpc.mockResolvedValue({
      data: { error: "invitation_expired" },
      error: null,
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/invitations/accept",
      headers,
      payload: { token: "b".repeat(64) },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      success: false,
      message: "Invitation has expired.",
    });
  });

  it("returns an error when invitation acceptance fails", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "P0001", message: "Invitation is invalid or has already been used" },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/invitations/accept",
      headers,
      payload: { token: "c".repeat(64) },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().message).toBe("Invitation is invalid or has already been used");
  });
});
