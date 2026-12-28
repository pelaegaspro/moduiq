"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted ? resolvedTheme === "dark" : true;

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label="Toggle color theme"
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className="h-8 gap-1.5 rounded-lg border-border bg-card px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
    >
      <span className="inline-flex size-3.5 items-center justify-center">
        {isDark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
      </span>
      <span className="hidden sm:inline" suppressHydrationWarning>
        {isDark ? "Light" : "Dark"}
      </span>
    </Button>
  );
}
