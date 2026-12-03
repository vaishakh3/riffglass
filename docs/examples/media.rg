input reel: Media = mediaFile("media/objects/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.rgmedia")
input voice: Media = mediaFile("media/objects/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.rgmedia")
input slate: Media = mediaFile("media/objects/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.rgmedia")
input plates: Media = mediaFile("media/objects/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.rgmedia")

video LaunchCut {
    let shot = footage(reel, sound = false)
        .trim(250ms, 1s)
        .narrate(voice, at = 125ms, gain = 0.8)
        .withCaption("FIRST SIGNAL")
    sequence [still(slate, duration = 500ms), shot]
}
export LaunchCut to "launch.mp4" at 30fps

const plateRate = rate(30000, 1001)
video Flight {
    let opening = footage(reel, sound = false).trim(0s, seconds(15, plateRate))
    let art = imageSequence(plates).trim(seconds(2, plateRate), seconds(10, plateRate))
    let credits = compose([art]).retime(2).narrate(voice, at = seconds(1, plateRate))
    sequence [opening, credits]
}
export Flight to "flight.mp4" at rate(30000, 1001)
