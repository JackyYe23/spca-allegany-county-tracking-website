import React, { useEffect, useMemo, useState } from "react";
import AlertCreateForm from "./AlertCreateForm";

function loadAlerts() {
  try {
    const alerts = JSON.parse(localStorage.getItem("dogActivity.alerts"));
    return Array.isArray(alerts) ? alerts : [];
  } catch {
    return [];
  }
}

export default function DogActivityAlerts() {
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alerts, setAlerts] = useState(loadAlerts);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [topicFilter, setTopicFilter] = useState("");
  const [urgencyFilter, setUrgencyFilter] = useState("");

  useEffect(() => {
    const refreshAlerts = () => setAlerts(loadAlerts());
    window.addEventListener("dog-alerts-updated", refreshAlerts);
    window.addEventListener("storage", refreshAlerts);
    return () => {
      window.removeEventListener("dog-alerts-updated", refreshAlerts);
      window.removeEventListener("storage", refreshAlerts);
    };
  }, []);

  const topics = useMemo(
    () => [...new Set(alerts.map((alert) => alert.topic).filter(Boolean))].sort(),
    [alerts]
  );
  const visibleAlerts = alerts.filter(
    (alert) =>
      (!topicFilter || alert.topic === topicFilter) &&
      (!urgencyFilter || alert.urgency === urgencyFilter)
  );

  return (
    <>
      <button
        type="button"
        className="header-alerts-button app-alerts-button"
        onClick={() => setAlertsOpen((open) => !open)}
        aria-expanded={alertsOpen}
        aria-label="Open alerts"
      >
        Alerts
      </button>

      {alertsOpen && (
        <div className="notes-popup-overlay" onClick={() => setAlertsOpen(false)}>
          <div className="notes-popup alert-popup" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              className="notes-popup-close"
              onClick={() => setAlertsOpen(false)}
              aria-label="Close alerts"
            >
              ×
            </button>
            <div className="alert-toolbar">
              <button
                type="button"
                className="alert-create-button"
                onClick={() => setShowCreateForm((open) => !open)}
                aria-expanded={showCreateForm}
              >
                Create Alert
              </button>
              <select
                aria-label="Filter by alert topic"
                value={topicFilter}
                onChange={(event) => setTopicFilter(event.target.value)}
              >
                <option value="">All topics</option>
                {topics.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
              <select
                aria-label="Filter by urgentness"
                value={urgencyFilter}
                onChange={(event) => setUrgencyFilter(event.target.value)}
              >
                <option value="">All urgentness</option>
                <option value="Urgent">Urgent</option>
                <option value="Normal">Not urgent</option>
              </select>
            </div>

            {showCreateForm && (
              <AlertCreateForm
                onSaved={(_, updated) => {
                  setAlerts(updated);
                  setShowCreateForm(false);
                }}
              />
            )}

            <div className="alert-list">
              {visibleAlerts.map((alert) => (
                <article className="alert-list-item" key={alert.id}>
                  <div className="alert-list-heading">
                    <strong>{alert.dogName}</strong>
                    <span>{alert.urgency === "Urgent" ? "Urgent" : "Not urgent"}</span>
                  </div>
                  <div className="alert-list-topic">
                    <strong>Topic:</strong> {alert.topic}
                  </div>
                  {(alert.date || alert.time) && (
                    <div className="alert-list-topic">
                      <strong>Date and time:</strong> {alert.date || "—"}{alert.time ? ` · ${alert.time}` : ""}
                    </div>
                  )}
                  <p>
                    <strong>Additional notes:</strong> {alert.message}
                  </p>
                  {(alert.firstName || alert.lastName) && (
                    <div className="alert-list-topic">
                      <strong>Created by:</strong> {[alert.firstName, alert.lastName].filter(Boolean).join(" ")}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
