import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

export const firebaseConfig = {
  apiKey: "AIzaSyBieGKcY4eNlHkurEIoHPLPgA-6IS_68yA",
  authDomain: "azymut-9.firebaseapp.com",
  databaseURL: "https://azymut-9-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "azymut-9",
  storageBucket: "azymut-9.firebasestorage.app",
  messagingSenderId: "251129226900",
  appId: "1:251129226900:web:123963732edf2617e33681",
  measurementId: "G-9FJ4PNDD05"
};

// Hasło organizatora (dokładnie "JD")
export const ADMIN_PASSWORD = "JD";

// Domyślny tryb widoczności drużyn: 'team' (Drużynowy) | 'all' (Wszyscy) | 'hidden' (Ukryty)
export const DEFAULT_VISIBILITY_MODE = "team";

const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);
