"use client";

import { useEffect } from "react";
import { startClarity } from "@/lib/clarity";

export function ClarityAnalytics() {
  useEffect(() => { startClarity(); }, []);
  return null;
}
