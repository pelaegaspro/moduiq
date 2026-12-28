"use client";

import * as React from "react";
import { Area, AreaChart, ResponsiveContainer } from "recharts";

interface KpiSparklineProps {
  data: { v: number }[];
  color?: string;
}

export function KpiSparkline({ data, color = "#8470ff" }: KpiSparklineProps) {
  const gradId = React.useId().replace(/:/g, "");
  const hasSignal = data.some((d) => d.v > 0);
  if (!hasSignal) {
    return (
      <div className="flex h-11 w-full items-center">
        <div className="h-px w-full border-t border-dashed border-border" />
      </div>
    );
  }
  return (
    <div className="h-11 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.32} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <Area
            type="monotone"
            dataKey="v"
            stroke={color}
            strokeWidth={2}
            fill={`url(#${gradId})`}
            dot={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
