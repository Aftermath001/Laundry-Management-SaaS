import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { apiClient } from "@/services/api-client";

export type BusinessRole = "owner" | "admin" | "manager" | "staff";

export type WorkspaceBusiness = {
  id: string;
  name: string;
  role: BusinessRole;
  membership_status?: string;
  [key: string]: unknown;
};

type WorkspaceContextValue = {
  businesses: WorkspaceBusiness[];
  activeBusiness: WorkspaceBusiness | null;
  activeBusinessId: string | null;
  loading: boolean;
  error: string;
  refreshWorkspaces: () => Promise<WorkspaceBusiness[]>;
  selectBusiness: (businessId: string) => void;
  clearWorkspaces: () => void;
};

const ACTIVE_BUSINESS_KEY = "laundryflow.active-business-id";
const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [businesses, setBusinesses] = useState<WorkspaceBusiness[]>([]);
  const [activeBusinessId, setActiveBusinessId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refreshWorkspaces = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await apiClient.get<{ businesses: WorkspaceBusiness[] }>("/v1/businesses");
      const nextBusinesses = response.businesses ?? [];
      const savedBusinessId =
        typeof window === "undefined"
          ? null
          : window.localStorage.getItem(ACTIVE_BUSINESS_KEY);
      const nextActiveBusinessId = nextBusinesses.some(
        (business) => business.id === savedBusinessId,
      )
        ? savedBusinessId
        : (nextBusinesses[0]?.id ?? null);

      setBusinesses(nextBusinesses);
      setActiveBusinessId(nextActiveBusinessId);

      if (typeof window !== "undefined") {
        if (nextActiveBusinessId) {
          window.localStorage.setItem(ACTIVE_BUSINESS_KEY, nextActiveBusinessId);
        } else {
          window.localStorage.removeItem(ACTIVE_BUSINESS_KEY);
        }
      }

      return nextBusinesses;
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "Unable to load your business workspaces.";
      setError(message);
      throw cause;
    } finally {
      setLoading(false);
    }
  }, []);

  const selectBusiness = useCallback(
    (businessId: string) => {
      if (!businesses.some((business) => business.id === businessId)) {
        throw new Error("You do not have access to that business workspace.");
      }
      setActiveBusinessId(businessId);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(ACTIVE_BUSINESS_KEY, businessId);
      }
    },
    [businesses],
  );

  const clearWorkspaces = useCallback(() => {
    setBusinesses([]);
    setActiveBusinessId(null);
    setError("");
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(ACTIVE_BUSINESS_KEY);
    }
  }, []);

  const activeBusiness = useMemo(
    () => businesses.find((business) => business.id === activeBusinessId) ?? null,
    [businesses, activeBusinessId],
  );

  const value = useMemo(
    () => ({
      businesses,
      activeBusiness,
      activeBusinessId,
      loading,
      error,
      refreshWorkspaces,
      selectBusiness,
      clearWorkspaces,
    }),
    [
      businesses,
      activeBusiness,
      activeBusinessId,
      loading,
      error,
      refreshWorkspaces,
      selectBusiness,
      clearWorkspaces,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkspace must be used within WorkspaceProvider.");
  }
  return context;
}
