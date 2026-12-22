"use client";

import { Line, LineChart, ResponsiveContainer } from "recharts";

interface KpiSparklineProps {
  data: { v: number }[];
}

export function KpiSparkline({ data }: KpiSparklineProps) {
  return (
    <div className="h-9 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data}>
          <Line
            type="monotone"
            dataKey="v"
            stroke="currentColor"
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
            className="text-muted-foreground/70"
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
