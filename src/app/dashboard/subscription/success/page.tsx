"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Box, CircularProgress, Typography } from "@mui/material";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";

const POLL_INTERVAL_MS = 2000;
const MAX_ATTEMPTS = 15; // 30 seconds total before giving up

export default function SubscriptionSuccessPage() {
  const router = useRouter();
  const [activated, setActivated] = useState(false);
  const attempts = useRef(0);

  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout>;

    async function poll() {
      try {
        const res = await fetch("/api/subscription/status");
        if (res.ok) {
          const data = await res.json();
          if (data.status === "active") {
            setActivated(true);
            // Brief pause so the user sees the success state before navigating.
            timeoutId = setTimeout(() => {
              router.replace("/dashboard/command-center");
            }, 1500);
            return;
          }
        }
      } catch {
        // Network hiccup — keep polling.
      }

      attempts.current += 1;
      if (attempts.current < MAX_ATTEMPTS) {
        timeoutId = setTimeout(poll, POLL_INTERVAL_MS);
      } else {
        // Webhook took too long — send them to command center anyway.
        // The subscription will reflect correctly once the page loads fresh.
        router.replace("/dashboard/command-center");
      }
    }

    timeoutId = setTimeout(poll, POLL_INTERVAL_MS);
    return () => clearTimeout(timeoutId);
  }, [router]);

  return (
    <Box
      sx={{
        minHeight: "60vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 3,
        textAlign: "center",
        px: 2,
      }}
    >
      {activated ? (
        <>
          <CheckCircleOutlineIcon sx={{ fontSize: 72, color: "success.main" }} />
          <Typography variant="h5" fontWeight={700}>
            You&apos;re all set!
          </Typography>
          <Typography color="text.secondary">
            Taking you to the Command Center…
          </Typography>
        </>
      ) : (
        <>
          <CircularProgress size={56} thickness={4} />
          <Typography variant="h5" fontWeight={700}>
            Activating your subscription…
          </Typography>
          <Typography color="text.secondary">
            This only takes a moment. Please don&apos;t close this tab.
          </Typography>
        </>
      )}
    </Box>
  );
}
