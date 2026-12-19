// Sentinel/1: UNO R3, four independent active-high LEDs. Each requires its own resistor.
#include <Arduino.h>
#include <string.h>

const uint8_t PINS[] = {4, 5, 6, 7};   // blue, yellow, orange, red
const unsigned long WATCHDOG_MS = 3500;
bool armed = false;
unsigned long lastCommand = 0, lastHello = 0;
char frame[24];
uint8_t lengthUsed = 0;
bool discard = false;

void showLevel(char value) {
  // Switch off first so there is never a transition with two LEDs lit.
  for (uint8_t i = 0; i < 4; ++i) digitalWrite(PINS[i], LOW);
  if (value >= '0' && value <= '3') digitalWrite(PINS[value - '0'], HIGH);
}

void hello() {
  Serial.println(F("SENTINEL/1 READY"));
  lastHello = millis();
}

void command() {
  if (lengthUsed && frame[lengthUsed - 1] == '\r') --lengthUsed;
  frame[lengthUsed] = '\0';
  if (!discard && !armed && strcmp(frame, "SENTINEL/1 OPEN") == 0) {
    showLevel('-');
    armed = true;
    lastCommand = millis();
    Serial.println(F("SENTINEL/1 OK"));
  } else if (!discard && armed && lengthUsed == 1 &&
             (frame[0] == '-' || (frame[0] >= '0' && frame[0] <= '3'))) {
    showLevel(frame[0]);
    lastCommand = millis();
    Serial.print(F("SENTINEL/1 ACK "));
    Serial.println(frame[0]);
  } else {
    showLevel('-');  // Invalid frames do not refresh the watchdog.
  }
  lengthUsed = 0;
  discard = false;
}

void setup() {
  for (uint8_t i = 0; i < 4; ++i) pinMode(PINS[i], OUTPUT);
  showLevel('-');
  Serial.begin(9600);
  hello();
}

void loop() {
  const unsigned long now = millis();
  if (armed && now - lastCommand >= WATCHDOG_MS) {
    showLevel('-');
    armed = false;
    lengthUsed = 0;
    discard = false;
    hello();
  } else if (!armed && now - lastHello >= 1000) {
    hello();
  }
  // Bounded, non-blocking input: incomplete lines cannot suspend the timeout.
  for (uint8_t n = 0; n < 32 && Serial.available() > 0; ++n) {
    const int c = Serial.read();
    if (c == '\n') command();
    else if (c <= 0 || c > 127 || lengthUsed >= sizeof(frame) - 1) discard = true;
    else if (!discard) frame[lengthUsed++] = (char)c;
  }
}
