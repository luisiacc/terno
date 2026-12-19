#import <AVFoundation/AVFoundation.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * Plan 502: an audio engine's microphone, started and stopped in Objective-C because Swift can't: AVFAudio answers a
 * microphone that changes under it (a headset connecting, a call starting) with an Objective-C exception, which Swift
 * can't catch and which ends the app. Here it's caught, and what was set up until then is undone.
 */
@interface TernoMicrophone : NSObject

/** The microphone's sound goes to `hear`, on the audio's own thread. On failure nothing is left running or tapped. */
+ (BOOL)startEngine:(AVAudioEngine *)engine
            hearing:(AVAudioNodeTapBlock)hear
              error:(NSError **)error NS_SWIFT_NAME(start(_:hearing:));

/** After this `hear` gets no more sound. Harmless on an engine that isn't running. */
+ (void)stopEngine:(AVAudioEngine *)engine NS_SWIFT_NAME(stop(_:));

@end

NS_ASSUME_NONNULL_END
