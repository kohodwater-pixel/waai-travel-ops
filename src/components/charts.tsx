"use client";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const C = { ink: "#363d4d", sand: "#c9ad7a", brand: "#c8202f", green: "#059669", sky: "#0284c7" };

export function MonthlyChart({ data, labels, rtl }: { data: { month: string; requests: number; collected: number; invoiced: number }[]; labels: { requests: string; collected: string; invoiced: string }; rtl: boolean }) {
  return (
    <div className="h-72 w-full" dir="ltr">
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#eceef2" vertical={false} />
          <XAxis dataKey="month" tick={{ fontSize: 11 }} reversed={rtl} />
          <YAxis yAxisId="m" orientation={rtl ? "right" : "left"} tick={{ fontSize: 11 }} />
          <YAxis yAxisId="r" orientation={rtl ? "left" : "right"} tick={{ fontSize: 11 }} allowDecimals={false} />
          <Tooltip />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar yAxisId="m" dataKey="invoiced" name={labels.invoiced} fill={C.sand} radius={[4, 4, 0, 0]} />
          <Bar yAxisId="m" dataKey="collected" name={labels.collected} fill={C.green} radius={[4, 4, 0, 0]} />
          <Bar yAxisId="r" dataKey="requests" name={labels.requests} fill={C.ink} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function StageChart({ data, rtl }: { data: { label: string; n: number; avg: number }[]; rtl: boolean }) {
  return (
    <div className="h-64 w-full" dir="ltr">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#eceef2" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 10 }} reversed={rtl} interval={0} />
          <YAxis tick={{ fontSize: 11 }} orientation={rtl ? "right" : "left"} />
          <Tooltip />
          <Line dataKey="avg" stroke={C.brand} strokeWidth={2} dot />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
