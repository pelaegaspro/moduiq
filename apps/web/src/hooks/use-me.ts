"use client";

import { useQuery } from "@tanstack/react-query";
import { ApiError, fetchMe, type MeResponse } from "@/lib/api-client";

export const ME_QUERY_KEY = ["me"] as const;

export function useMe(enabled = true) {
  return useQuery<MeResponse, ApiError>({
    queryKey: ME_QUERY_KEY,
    queryFn: fetchMe,
    retry: false,
    staleTime: 60_000,
    enabled,
  });
}
