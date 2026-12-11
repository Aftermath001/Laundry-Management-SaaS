import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseClient } from "../../config/supabase";
import { registerAuth } from "../../plugins/auth";
import { teamRoutes } from "./team.routes";

vi.mock("../../config/supabase", () => ({
  createSupabaseClient: vi.fn(),
}));

const mockedCreateClient = vi.mocked(createSupabaseClient);

const businessId = "11111111-1111-4111-8111-111111111111";
const memberId = "22222222-2222-4222-8222-222222222222";
const branchId = "33333333-3333-4333-8333-333333333333";

describe("Business team routes", () => {
  let app: FastifyInstance;
  let rpc: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.clearAllMocks();

    app = Fastify();
    rpc = vi.fn().mockResolvedValue({ data: [], error: null });

    mockedCreateClient.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: {
            user: { id: "test-user-id", email: "test@example.com" },
          },
          error: null,
        }),
      },
      rpc,
    } as never);

    await registerAuth(app);
    await teamRoutes(app);
  });

  afterEach(async () => {
    await app.close();
  });

  const headers = {
    authorization: "Bearer valid-token",
  };

  it("returns team members successfully", async () => {
    rpc.mockResolvedValue({
      data: [{ id: memberId, role: "manager" }],
      error: null,
    });

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/businesses/${businessId}/team-members`,
      headers,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().members).toHaveLength(1);
    expect(rpc).toHaveBeenCalledWith("get_business_team_members", {
      p_business_id: businessId,
    });
  });

  it("rejects an invalid business ID", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/businesses/invalid-id/team-members",
      headers,
    });

    expect(response.statusCode).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests", async () => {
    const response = await app.inject({
      method: "GET",
      url: `/api/v1/businesses/${businessId}/team-members`,
    });

    expect(response.statusCode).toBe(401);
  });

  it("returns 403 when team access is denied", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "Permission denied" },
    });

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/businesses/${businessId}/team-members`,
      headers,
    });

    expect(response.statusCode).toBe(403);
  });

  it("returns 500 when team retrieval fails", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "XX000", message: "Database error" },
    });

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/businesses/${businessId}/team-members`,
      headers,
    });

    expect(response.statusCode).toBe(500);
  });

  it("updates a member's role and branch assignments", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/businesses/${businessId}/team-members/${memberId}/access`,
      headers,
      payload: {
        role: "manager",
        branch_ids: [branchId],
      },
    });

    expect(response.statusCode).toBe(200);
    expect(rpc).toHaveBeenCalledWith("update_business_member_access", {
      p_business_id: businessId,
      p_member_id: memberId,
      p_role: "manager",
      p_branch_ids: [branchId],
    });
  });

  it("rejects invalid role and branch assignment payloads", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/businesses/${businessId}/team-members/${memberId}/access`,
      headers,
      payload: {
        role: "owner",
        branch_ids: ["invalid-id"],
      },
    });

    expect(response.statusCode).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns 403 when access modification is forbidden", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "Permission denied" },
    });

    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/businesses/${businessId}/team-members/${memberId}/access`,
      headers,
      payload: {
        role: "staff",
        branch_ids: [branchId],
      },
    });

    expect(response.statusCode).toBe(403);
  });

  it("returns 404 when the target member does not exist", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: "P0002", message: "Member not found" },
    });

    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/businesses/${businessId}/team-members/${memberId}/access`,
      headers,
      payload: {
        role: "staff",
        branch_ids: [branchId],
      },
    });

    expect(response.statusCode).toBe(404);
  });

  it.each(["suspended", "active"] as const)(
    "updates membership status to %s",
    async (status) => {
      const response = await app.inject({
        method: "PATCH",
        url: `/api/v1/businesses/${businessId}/team-members/${memberId}/status`,
        headers,
        payload: { status },
      });

      expect(response.statusCode).toBe(200);
      expect(rpc).toHaveBeenCalledWith("set_business_member_status", {
        p_business_id: businessId,
        p_member_id: memberId,
        p_status: status,
      });
    },
  );

  it("rejects invalid membership statuses", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: `/api/v1/businesses/${businessId}/team-members/${memberId}/status`,
      headers,
      payload: { status: "deleted" },
    });

    expect(response.statusCode).toBe(400);
  });
});
