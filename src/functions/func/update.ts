import { HTTPCODES } from "@libs/models/codes";
import { Profile, ProfileModel } from "@libs/models/profile";

export type UpdateProps = Pick<Profile, 'name' | 'sex' | 'dob' | 'about' | 'pics' | 'social' | 'location'>

export async function update(subId: string, body: UpdateProps) {
    if (!subId) {
        return HTTPCODES.UNAUTHORIZED
    }

    const profileDoc = await ProfileModel.findOne({ subId });

    if (!profileDoc || profileDoc.disabledAt || profileDoc.rejectedAt || profileDoc.deletedAt) {
        return HTTPCODES.FORBIDDEN
    }
    if (!profileDoc.completedAt) {
        profileDoc.name = body.name;
        profileDoc.dob = new Date(body.dob);
        profileDoc.completedAt = new Date()
    }

    profileDoc.about = body.about;
    profileDoc.pics = body.pics;
    profileDoc.social = body.social;
    profileDoc.location = body.location;
    profileDoc.points = { "type": "Point", coordinates: [ body.location?.longitude || 0, body.location?.latitude || 0 ] };
    await profileDoc.save();

    return {
        data: profileDoc
    }
}
