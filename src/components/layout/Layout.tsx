"use client";

import { ReactNode } from "react";

import { TopNav } from "./TopNav";

interface LayoutProps {
  children: ReactNode;
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  fill?: boolean;
}

export const Layout = ({ children, title, subtitle, actions, fill = false }: LayoutProps) => {
  return (
    <div
      className={
        fill
          ? "flex h-screen flex-col overflow-hidden bg-gray-50"
          : "flex min-h-screen flex-col bg-gray-50"
      }
    >
      <TopNav />
      <main className={fill ? "flex min-h-0 flex-1 flex-col p-6" : "flex-1 p-6"}>
        {(title || subtitle || actions) && (
          <div className={fill ? "mb-6 shrink-0" : "mb-6"}>
            <div className="flex items-center justify-between">
              <div>
                {title && <h1 className="text-2xl font-bold text-gray-900">{title}</h1>}
                {subtitle && <p className="mt-1 text-sm text-gray-600">{subtitle}</p>}
              </div>
              {actions && <div className="flex items-center space-x-3">{actions}</div>}
            </div>
          </div>
        )}
        {fill ? <div className="min-h-0 flex-1">{children}</div> : children}
      </main>
    </div>
  );
};
