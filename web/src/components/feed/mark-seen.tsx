"use client";

import { useEffect } from "react";

import { sendSeen } from "./seen-tracker";

/** Opening a post's page counts as having seen it. */
export function MarkSeen({ postId }: { postId: string }) {
  useEffect(() => {
    void sendSeen([postId]);
  }, [postId]);
  return null;
}
