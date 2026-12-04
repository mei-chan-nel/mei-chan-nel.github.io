const base = "https://www.gstatic.com/firebasejs/13.4.0/";
const config = {
  apiKey: "AIzaSyC6i9WoWhili8WjQc-WhQZG7k5e68H7hhM",
  authDomain: "study-atlas-info.firebaseapp.com",
  projectId: "study-atlas-info",
  storageBucket: "study-atlas-info.firebasestorage.app",
  messagingSenderId: "392539732169",
  appId: "1:392539732169:web:c59204e93ca2791e54b518",
};
export async function firebase() {
  const [apps, authApi, api] = await Promise.all(
    ["app", "auth", "firestore-lite"].map(
      (n) => import(base + "firebase-" + n + ".js"),
    ),
  );
  const app =
    apps.getApps().find((a) => a.name === "study-atlas") ||
    apps.initializeApp(config, "study-atlas");
  return {
    auth: authApi.getAuth(app),
    db: api.getFirestore(app),
    authApi,
    api,
  };
}
