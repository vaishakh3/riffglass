// Mellow · a portable mono amplifier. Front faces +Z. The soles sit at Y = 0.
// Each control belongs to one named solid. The fixed trim allows for the dial and fader travel.
const shellEnamel: String = control("#f1d6a4", format = "hex6", label = "Cabinet enamel")
const trimAlloy: String = control("#dbab6e", format = "hex6", label = "Front trim")
const clothTint: String = control("#302328", format = "hex6", label = "Speaker cloth")
const panelTint: String = control("#144d50", format = "hex6", label = "Fader panel")
const level: Length = control(0.081m, min = 0.059m, max = 0.116m, step = 0.001m, label = "Fader height above the table")
const thumbWidth: Length = control(0.025m, min = 0.018m, max = 0.03m, step = 0.001m, label = "Fader width")
const thumbTint: String = control("#e6572e", format = "hex6", label = "Fader finish")
const lightRadius: Length = control(0.003m, min = 0.002m, max = 0.004m, step = 0.001m, label = "Pilot light radius")
const lightTint: String = control("#ffaf3f", format = "hex6", label = "Pilot glass")
const plateWidth: Length = control(0.035m, min = 0.03m, max = 0.042m, step = 0.001m, label = "Badge width")
const plateTint: String = control("#a33522", format = "hex6", label = "Badge enamel")
const volumeRadius: Length = control(0.017m, min = 0.014m, max = 0.022m, step = 0.001m, label = "Volume knob radius")
const volumeTint: String = control("#25232a", format = "hex6", label = "Volume knob finish")
const toneRadius: Length = control(0.016m, min = 0.011m, max = 0.018m, step = 0.001m, label = "Tone knob radius")
const toneTint: String = control("#f5ddb3", format = "hex6", label = "Tone knob finish")
const switchTint: String = control("#d44324", format = "hex6", label = "Power switch")
const gripWidth: Length = control(0.151m, min = 0.146m, max = 0.166m, step = 0.001m, label = "Handle width")
const gripTint: String = control("#71432f", format = "hex6", label = "Handle leather")

const bronze = "#af7543"
const gold = "#e1b376"
const ink = "#231f23"
const cream = "#f8e5b6"

// Ivory shell, inset front and four rubber feet with metal shoes.
const Cabinet = merge([
    roundedBox(0.286m, 0.156m, 0.122m, 0.019m, 4).at(0m, 0.093m, 0m)
        .paint(shellEnamel).material(0.07, 0.29).namedPart("cabinet"),
    roundedBox(0.252m, 0.125m, 0.018m, 0.009m, 2).at(0m, 0.093m, 0.0555m)
        .paint("#452e27").material(0.12, 0.38).namedPart("bead"),
    roundedBox(0.248m, 0.121m, 0.016m, 0.008m, 2).at(0m, 0.093m, 0.058m)
        .paint(trimAlloy).material(0.69, 0.31).namedPart("fascia"),
    roundedBox(0.173m, 0.111m, 0.01m, 0.005m, 2).at(-0.033m, 0.093m, 0.0626m)
        .paint(clothTint).material(0, 0.88).namedPart("cloth"),
    roundedBox(0.061m, 0.111m, 0.01m, 0.005m, 2).at(0.088m, 0.093m, 0.063m)
        .paint(panelTint).material(0.17, 0.34).namedPart("panel"),
    cylinder(0.011m, 0.012m, 24).smooth().at(-0.101m, 0.006m, 0.035m)
        .paint(ink).material(0, 0.69).namedPart("foot/lf"),
    cylinder(0.012m, 0.003m, 24).smooth().at(-0.101m, 0.0135m, 0.035m)
        .paint(bronze).material(0.65, 0.36).namedPart("shoe/lf"),
    cylinder(0.011m, 0.012m, 24).smooth().at(0.101m, 0.006m, 0.035m)
        .paint(ink).material(0, 0.69).namedPart("foot/rf"),
    cylinder(0.012m, 0.003m, 24).smooth().at(0.101m, 0.0135m, 0.035m)
        .paint(bronze).material(0.65, 0.36).namedPart("shoe/rf"),
    cylinder(0.011m, 0.012m, 24).smooth().at(-0.101m, 0.006m, -0.035m)
        .paint(ink).material(0, 0.69).namedPart("foot/lr"),
    cylinder(0.012m, 0.003m, 24).smooth().at(-0.101m, 0.0135m, -0.035m)
        .paint(bronze).material(0.65, 0.36).namedPart("shoe/lr"),
    cylinder(0.011m, 0.012m, 24).smooth().at(0.101m, 0.006m, -0.035m)
        .paint(ink).material(0, 0.69).namedPart("foot/rr"),
    cylinder(0.012m, 0.003m, 24).smooth().at(0.101m, 0.0135m, -0.035m)
        .paint(bronze).material(0.65, 0.36).namedPart("shoe/rr")
])

// Dark weave behind fifteen brass ribs. A five-bar enamel badge sits on the ribs.
const Grille = merge([
    box(0.0014m, 0.099m, 0.001m).at(-0.113m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n1"),
    box(0.0014m, 0.099m, 0.001m).at(-0.105m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n2"),
    box(0.0014m, 0.099m, 0.001m).at(-0.097m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n3"),
    box(0.0014m, 0.099m, 0.001m).at(-0.089m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n4"),
    box(0.0014m, 0.099m, 0.001m).at(-0.081m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n5"),
    box(0.0014m, 0.099m, 0.001m).at(-0.073m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n6"),
    box(0.0014m, 0.099m, 0.001m).at(-0.065m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n7"),
    box(0.0014m, 0.099m, 0.001m).at(-0.057m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n8"),
    box(0.0014m, 0.099m, 0.001m).at(-0.049m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n9"),
    box(0.0014m, 0.099m, 0.001m).at(-0.041m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n10"),
    box(0.0014m, 0.099m, 0.001m).at(-0.033m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n11"),
    box(0.0014m, 0.099m, 0.001m).at(-0.025m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n12"),
    box(0.0014m, 0.099m, 0.001m).at(-0.017m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n13"),
    box(0.0014m, 0.099m, 0.001m).at(-0.009m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n14"),
    box(0.0014m, 0.099m, 0.001m).at(-0.001m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n15"),
    box(0.0014m, 0.099m, 0.001m).at(0.007m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n16"),
    box(0.0014m, 0.099m, 0.001m).at(0.015m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n17"),
    box(0.0014m, 0.099m, 0.001m).at(0.023m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n18"),
    box(0.0014m, 0.099m, 0.001m).at(0.031m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n19"),
    box(0.0014m, 0.099m, 0.001m).at(0.039m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n20"),
    box(0.0014m, 0.099m, 0.001m).at(0.047m, 0.093m, 0.06785m)
        .paint("#906440").material(0.13, 0.67).namedPart("warp/n21"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.044m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n1"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.051m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n2"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.058m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n3"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.065m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n4"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.072m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n5"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.079m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n6"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.086m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n7"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.093m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n8"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.1m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n9"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.107m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n10"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.114m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n11"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.121m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n12"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.128m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n13"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.135m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n14"),
    roundedBox(0.162m, 0.0033m, 0.0032m, 0.0015m, 1).at(-0.033m, 0.142m, 0.0696m)
        .paint("#d0985b").material(0.53, 0.38).namedPart("rib/n15"),
    roundedBox(plateWidth, 0.019m, 0.004m, 0.0019m, 1).at(0.022m, 0.06m, 0.0731m)
        .paint(plateTint).material(0.17, 0.24).namedPart("badge"),
    box(0.0021m, 0.005m, 0.001m).at(0.014m, 0.06m, 0.07545m)
        .paint(cream).material(0.22, 0.31).namedPart("mark/n1"),
    box(0.0021m, 0.01m, 0.001m).at(0.018m, 0.06m, 0.07545m)
        .paint(cream).material(0.22, 0.31).namedPart("mark/n2"),
    box(0.0021m, 0.014m, 0.001m).at(0.022m, 0.06m, 0.07545m)
        .paint(cream).material(0.22, 0.31).namedPart("mark/n3"),
    box(0.0021m, 0.008m, 0.001m).at(0.026m, 0.06m, 0.07545m)
        .paint(cream).material(0.22, 0.31).namedPart("mark/n4"),
    box(0.0021m, 0.004m, 0.001m).at(0.03m, 0.06m, 0.07545m)
        .paint(cream).material(0.22, 0.31).namedPart("mark/n5")
])

// The slider travels vertically. The amber pilot has a brass bezel.
const Meter = merge([
    roundedBox(0.006m, 0.068m, 0.002m, 0.001m, 1).at(0.083m, 0.087m, 0.0687m)
        .paint("#161a1b").material(0.12, 0.65).namedPart("slot"),
    box(0.008m, 0.0013m, 0.001m).at(0.107m, 0.057m, 0.06825m)
        .paint(cream).material(0.24, 0.4).namedPart("scale/n1"),
    box(0.004m, 0.0013m, 0.001m).at(0.109m, 0.063m, 0.06825m)
        .paint(cream).material(0.24, 0.4).namedPart("scale/n2"),
    box(0.008m, 0.0013m, 0.001m).at(0.107m, 0.069m, 0.06825m)
        .paint(cream).material(0.24, 0.4).namedPart("scale/n3"),
    box(0.004m, 0.0013m, 0.001m).at(0.109m, 0.075m, 0.06825m)
        .paint(cream).material(0.24, 0.4).namedPart("scale/n4"),
    box(0.008m, 0.0013m, 0.001m).at(0.107m, 0.081m, 0.06825m)
        .paint(cream).material(0.24, 0.4).namedPart("scale/n5"),
    box(0.004m, 0.0013m, 0.001m).at(0.109m, 0.087m, 0.06825m)
        .paint(cream).material(0.24, 0.4).namedPart("scale/n6"),
    box(0.008m, 0.0013m, 0.001m).at(0.107m, 0.093m, 0.06825m)
        .paint(cream).material(0.24, 0.4).namedPart("scale/n7"),
    box(0.004m, 0.0013m, 0.001m).at(0.109m, 0.099m, 0.06825m)
        .paint(cream).material(0.24, 0.4).namedPart("scale/n8"),
    box(0.008m, 0.0013m, 0.001m).at(0.107m, 0.105m, 0.06825m)
        .paint(cream).material(0.24, 0.4).namedPart("scale/n9"),
    box(0.004m, 0.0013m, 0.001m).at(0.109m, 0.111m, 0.06825m)
        .paint(cream).material(0.24, 0.4).namedPart("scale/n10"),
    box(0.008m, 0.0013m, 0.001m).at(0.107m, 0.117m, 0.06825m)
        .paint(cream).material(0.24, 0.4).namedPart("scale/n11"),
    roundedBox(thumbWidth, 0.011m, 0.01m, 0.0025m, 2).at(0.083m, level, 0.0737m)
        .paint(thumbTint).material(0.07, 0.27).namedPart("fader"),
    sphere(0.0052m, 18).smooth().at(0.087m, 0.134m, 0.066m)
        .paint(gold).material(0.69, 0.35).namedPart("socket"),
    sphere(lightRadius, 18).smooth().at(0.087m, 0.134m, 0.07075m)
        .paint(lightTint).material(0.08, 0.16, "#f28130", 0.36).namedPart("pilot"),
    box(0.036m, 0.0015m, 0.001m).at(0.087m, 0.046m, 0.06835m)
        .paint(gold).material(0.54, 0.28).namedPart("meterLine")
])

// Two dials on stepped metal collars, ivory witness lines and a bank of piano keys.
const Console = merge([
    roundedBox(0.231m, 0.01m, 0.074m, 0.005m, 2).at(0m, 0.168m, 0.001m)
        .paint("#482f27").material(0.09, 0.41).namedPart("console"),
    roundedBox(0.226m, 0.003m, 0.069m, 0.0015m, 1).at(0m, 0.173m, 0.001m)
        .paint("#1a3838").material(0.16, 0.35).namedPart("inlay"),
    cylinder(0.0245m, 0.002m, 48).smooth().at(0.082m, 0.1755m, 0.009m)
        .paint(ink).material(0.09, 0.42).namedPart("volume/seat"),
    cylinder(0.0235m, 0.003m, 48).smooth().at(0.082m, 0.178m, 0.009m)
        .paint(gold).material(0.72, 0.27).namedPart("volume/ring"),
    box(0.001m, 0.001m, 0.001m).at(0.064213m, 0.1795m, -0.005184m)
        .paint(ink).material(0.08, 0.43).namedPart("volume/tick0"),
    box(0.001m, 0.001m, 0.001m).at(0.05982m, 0.1795m, 0.003938m)
        .paint(ink).material(0.08, 0.43).namedPart("volume/tick1"),
    box(0.001m, 0.001m, 0.001m).at(0.05982m, 0.1795m, 0.014062m)
        .paint(ink).material(0.08, 0.43).namedPart("volume/tick2"),
    box(0.001m, 0.001m, 0.001m).at(0.064213m, 0.1795m, 0.023184m)
        .paint(ink).material(0.08, 0.43).namedPart("volume/tick3"),
    box(0.001m, 0.001m, 0.001m).at(0.072129m, 0.1795m, 0.029497m)
        .paint(ink).material(0.08, 0.43).namedPart("volume/tick4"),
    box(0.001m, 0.001m, 0.001m).at(0.082m, 0.1795m, 0.03175m)
        .paint("#ad3620").material(0.08, 0.43).namedPart("volume/tick5"),
    box(0.001m, 0.001m, 0.001m).at(0.091871m, 0.1795m, 0.029497m)
        .paint(ink).material(0.08, 0.43).namedPart("volume/tick6"),
    box(0.001m, 0.001m, 0.001m).at(0.099787m, 0.1795m, 0.023184m)
        .paint(ink).material(0.08, 0.43).namedPart("volume/tick7"),
    box(0.001m, 0.001m, 0.001m).at(0.10418m, 0.1795m, 0.014062m)
        .paint(ink).material(0.08, 0.43).namedPart("volume/tick8"),
    box(0.001m, 0.001m, 0.001m).at(0.10418m, 0.1795m, 0.003938m)
        .paint(ink).material(0.08, 0.43).namedPart("volume/tick9"),
    box(0.001m, 0.001m, 0.001m).at(0.099787m, 0.1795m, -0.005184m)
        .paint(ink).material(0.08, 0.43).namedPart("volume/tick10"),
    cylinder(volumeRadius, 0.019m, 56).smooth().at(0.082m, 0.189m, 0.009m)
        .paint(volumeTint).material(0.22, 0.32).namedPart("volume"),
    box(0.0022m, 0.001m, 0.01m).at(0.082m, 0.1988m, 0.0157m)
        .paint(cream).material(0, 0.38).namedPart("volume/index"),
    cylinder(0.0205m, 0.002m, 48).smooth().at(0.03m, 0.1755m, 0.009m)
        .paint(ink).material(0.09, 0.42).namedPart("tone/seat"),
    cylinder(0.0195m, 0.003m, 48).smooth().at(0.03m, 0.178m, 0.009m)
        .paint(gold).material(0.72, 0.27).namedPart("tone/ring"),
    box(0.001m, 0.001m, 0.001m).at(0.015341m, 0.1795m, -0.00269m)
        .paint(ink).material(0.08, 0.43).namedPart("tone/tick0"),
    box(0.001m, 0.001m, 0.001m).at(0.01172m, 0.1795m, 0.004828m)
        .paint(ink).material(0.08, 0.43).namedPart("tone/tick1"),
    box(0.001m, 0.001m, 0.001m).at(0.01172m, 0.1795m, 0.013172m)
        .paint(ink).material(0.08, 0.43).namedPart("tone/tick2"),
    box(0.001m, 0.001m, 0.001m).at(0.015341m, 0.1795m, 0.02069m)
        .paint(ink).material(0.08, 0.43).namedPart("tone/tick3"),
    box(0.001m, 0.001m, 0.001m).at(0.021865m, 0.1795m, 0.025893m)
        .paint(ink).material(0.08, 0.43).namedPart("tone/tick4"),
    box(0.001m, 0.001m, 0.001m).at(0.03m, 0.1795m, 0.02775m)
        .paint("#ad3620").material(0.08, 0.43).namedPart("tone/tick5"),
    box(0.001m, 0.001m, 0.001m).at(0.038135m, 0.1795m, 0.025893m)
        .paint(ink).material(0.08, 0.43).namedPart("tone/tick6"),
    box(0.001m, 0.001m, 0.001m).at(0.044659m, 0.1795m, 0.02069m)
        .paint(ink).material(0.08, 0.43).namedPart("tone/tick7"),
    box(0.001m, 0.001m, 0.001m).at(0.04828m, 0.1795m, 0.013172m)
        .paint(ink).material(0.08, 0.43).namedPart("tone/tick8"),
    box(0.001m, 0.001m, 0.001m).at(0.04828m, 0.1795m, 0.004828m)
        .paint(ink).material(0.08, 0.43).namedPart("tone/tick9"),
    box(0.001m, 0.001m, 0.001m).at(0.044659m, 0.1795m, -0.00269m)
        .paint(ink).material(0.08, 0.43).namedPart("tone/tick10"),
    cylinder(toneRadius, 0.019m, 56).smooth().at(0.03m, 0.189m, 0.009m)
        .paint(toneTint).material(0.22, 0.32).namedPart("tone"),
    box(0.0022m, 0.001m, 0.007m).at(0.03m, 0.1988m, 0.01369m)
        .paint(ink).material(0, 0.38).namedPart("tone/index"),
    roundedBox(0.088m, 0.003m, 0.03m, 0.0015m, 1).at(-0.056m, 0.176m, 0.009m)
        .paint(ink).material(0.07, 0.55).namedPart("keybed"),
    roundedBox(0.018m, 0.012m, 0.024m, 0.002m, 2).at(-0.087m, 0.179m, 0.009m)
        .paint(switchTint).material(0.05, 0.26).namedPart("power"),
    roundedBox(0.018m, 0.012m, 0.024m, 0.002m, 2).at(-0.0665m, 0.182m, 0.009m)
        .paint(cream).material(0.05, 0.26).namedPart("input"),
    roundedBox(0.018m, 0.012m, 0.024m, 0.002m, 2).at(-0.046m, 0.182m, 0.009m)
        .paint(cream).material(0.05, 0.26).namedPart("bass"),
    roundedBox(0.018m, 0.012m, 0.024m, 0.002m, 2).at(-0.0255m, 0.182m, 0.009m)
        .paint(cream).material(0.05, 0.26).namedPart("treble")
])

// Raised leather grip and brass hardware.
const Handle = merge([
    roundedBox(0.024m, 0.005m, 0.014m, 0.002m, 1).at(-0.063m, 0.1765m, -0.026m)
        .paint(bronze).material(0.68, 0.28).namedPart("mount/left"),
    roundedBox(0.013m, 0.036m, 0.012m, 0.003m, 1).at(-0.063m, 0.195m, -0.026m)
        .paint(gold).material(0.74, 0.28).namedPart("post/left"),
    cylinder(0.0035m, 0.002m, 24).smooth().at(-0.063m, 0.219m, -0.026m)
        .paint(gold).material(0.71, 0.27).namedPart("rivet/left"),
    roundedBox(0.024m, 0.005m, 0.014m, 0.002m, 1).at(0.063m, 0.1765m, -0.026m)
        .paint(bronze).material(0.68, 0.28).namedPart("mount/right"),
    roundedBox(0.013m, 0.036m, 0.012m, 0.003m, 1).at(0.063m, 0.195m, -0.026m)
        .paint(gold).material(0.74, 0.28).namedPart("post/right"),
    cylinder(0.0035m, 0.002m, 24).smooth().at(0.063m, 0.219m, -0.026m)
        .paint(gold).material(0.71, 0.27).namedPart("rivet/right"),
    roundedBox(gripWidth, 0.013m, 0.014m, 0.006m, 2).at(0m, 0.212m, -0.026m)
        .paint(gripTint).material(0.03, 0.57).namedPart("handle")
])

// Side vents and removable back plate.
const Service = merge([
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(0.1426m, 0.094m, -0.03m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/right1"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(0.1426m, 0.094m, -0.02m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/right2"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(0.1426m, 0.094m, -0.01m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/right3"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(0.1426m, 0.094m, 0m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/right4"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(0.1426m, 0.094m, 0.01m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/right5"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(0.1426m, 0.094m, 0.02m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/right6"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(0.1426m, 0.094m, 0.03m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/right7"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(-0.1426m, 0.094m, -0.03m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/left1"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(-0.1426m, 0.094m, -0.02m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/left2"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(-0.1426m, 0.094m, -0.01m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/left3"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(-0.1426m, 0.094m, 0m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/left4"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(-0.1426m, 0.094m, 0.01m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/left5"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(-0.1426m, 0.094m, 0.02m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/left6"),
    roundedBox(0.002m, 0.06m, 0.0046m, 0.001m, 1).at(-0.1426m, 0.094m, 0.03m)
        .paint("#4d3e33").material(0.09, 0.58).namedPart("vent/left7"),
    roundedBox(0.216m, 0.095m, 0.008m, 0.004m, 2).at(0m, 0.094m, -0.058m)
        .paint("#553c30").material(0.05, 0.59).namedPart("service"),
    roundedBox(0.129m, 0.004m, 0.002m, 0.001m, 1).at(0m, 0.094m, -0.0627m)
        .paint(ink).material(0, 0.71).namedPart("rear/n1"),
    roundedBox(0.129m, 0.004m, 0.002m, 0.001m, 1).at(0m, 0.102m, -0.0627m)
        .paint(ink).material(0, 0.71).namedPart("rear/n2"),
    roundedBox(0.129m, 0.004m, 0.002m, 0.001m, 1).at(0m, 0.11m, -0.0627m)
        .paint(ink).material(0, 0.71).namedPart("rear/n3"),
    roundedBox(0.129m, 0.004m, 0.002m, 0.001m, 1).at(0m, 0.118m, -0.0627m)
        .paint(ink).material(0, 0.71).namedPart("rear/n4"),
    roundedBox(0.129m, 0.004m, 0.002m, 0.001m, 1).at(0m, 0.126m, -0.0627m)
        .paint(ink).material(0, 0.71).namedPart("rear/n5"),
    sphere(0.0026m, 18).smooth().at(-0.098m, 0.056m, -0.0615m)
        .paint(bronze).material(0.72, 0.29).namedPart("screw/n00"),
    sphere(0.0026m, 18).smooth().at(-0.098m, 0.132m, -0.0615m)
        .paint(bronze).material(0.72, 0.29).namedPart("screw/n01"),
    sphere(0.0026m, 18).smooth().at(0.098m, 0.056m, -0.0615m)
        .paint(bronze).material(0.72, 0.29).namedPart("screw/n10"),
    sphere(0.0026m, 18).smooth().at(0.098m, 0.132m, -0.0615m)
        .paint(bronze).material(0.72, 0.29).namedPart("screw/n11"),
    box(0.054m, 0.016m, 0.001m).at(0m, 0.067m, -0.0624m)
        .paint(gold).material(0.55, 0.31).namedPart("serial")
])

const Model = merge([Cabinet, Grille, Meter, Console, Handle, Service])
export Model to "mellow.glb"

video Film { sequence [Model.orbit(6s, start = 24deg, elevation = 19deg, background = "#202926")] }
export Film to "mellow.mp4" at 24fps
