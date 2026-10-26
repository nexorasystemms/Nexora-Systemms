// Startup file for cPanel "Setup Node.js App" (Phusion Passenger).
// Passenger loads this file with require(), but Nexora is an ES module, so load it with import().
// Passenger supplies the port; the app's app.listen() is handled by Passenger automatically.
import("./dist/index.js").catch((error) => {
  console.error("Nexora failed to start:", error);
  process.exit(1);
});
