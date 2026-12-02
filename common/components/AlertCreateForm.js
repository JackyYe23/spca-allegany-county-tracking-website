import React, { useState } from "react";
import EXAMPLE_DOGS from "../data/exampleDogs";

const ALERTS_KEY = "dogActivity.alerts";

function getTodayISO() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function getCurrentTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

export function saveAlert(alert) {
  let alerts = [];
  try {
    const saved = JSON.parse(localStorage.getItem(ALERTS_KEY));
    if (Array.isArray(saved)) alerts = saved;
  } catch {
    // Start a new list if browser storage is unavailable or malformed.
  }

  const updated = [alert, ...alerts];
  try {
    localStorage.setItem(ALERTS_KEY, JSON.stringify(updated));
  } catch {
    // The caller still receives the new alert for this visit.
  }
  window.dispatchEvent(new Event("dog-alerts-updated"));
  return updated;
}

export default function AlertCreateForm({ initialDogName = "", onCancel, onSaved }) {
  const [dogName, setDogName] = useState(initialDogName);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [alertDate, setAlertDate] = useState(getTodayISO);
  const [alertTime, setAlertTime] = useState(getCurrentTime);
  const [topic, setTopic] = useState("");
  const [urgency, setUrgency] = useState("Normal");
  const [message, setMessage] = useState("");

  const handleSubmit = (event) => {
    event.preventDefault();
    const today = getTodayISO();
    if (alertDate > today || (alertDate === today && alertTime > getCurrentTime())) return;

    const alert = {
      id: globalThis.crypto?.randomUUID?.() || `${Date.now()}`,
      dogName,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      date: alertDate,
      time: alertTime,
      topic: topic.trim(),
      urgency,
      message: message.trim(),
      createdAt: new Date().toISOString(),
    };
    const alerts = saveAlert(alert);
    onSaved?.(alert, alerts);
  };

  return (
    <form className="alert-create-form" onSubmit={handleSubmit}>
      <label>
        First Name
        <input value={firstName} onChange={(event) => setFirstName(event.target.value)} required />
      </label>
      <label>
        Last Name
        <input value={lastName} onChange={(event) => setLastName(event.target.value)} required />
      </label>
      <label>
        Date
        <input type="date" value={alertDate} max={getTodayISO()} onChange={(event) => setAlertDate(event.target.value)} required />
      </label>
      <label>
        Time
        <input type="time" value={alertTime} max={alertDate === getTodayISO() ? getCurrentTime() : undefined} onChange={(event) => setAlertTime(event.target.value)} required />
      </label>
      <label>
        Dog
        <select value={dogName} onChange={(event) => setDogName(event.target.value)} required>
          <option value="">Select a dog</option>
          {EXAMPLE_DOGS.map((dog) => <option key={dog.id} value={dog.name}>{dog.name}</option>)}
        </select>
      </label>
      <label>
        Topic
        <input value={topic} onChange={(event) => setTopic(event.target.value)} required />
      </label>
      <label>
        Urgentness
        <select value={urgency} onChange={(event) => setUrgency(event.target.value)}>
          <option value="Normal">Not urgent</option>
          <option value="Urgent">Urgent</option>
        </select>
      </label>
      <label>
        Additional notes
        <textarea value={message} onChange={(event) => setMessage(event.target.value)} required rows="3" />
      </label>
      <div className="alert-form-actions">
        {onCancel && <button type="button" className="alert-cancel-button" onClick={onCancel}>Cancel</button>}
        <button type="submit" className="alert-create-button alert-save-button">Save Alert</button>
      </div>
    </form>
  );
}
